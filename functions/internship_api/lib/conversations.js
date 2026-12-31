'use strict';

/**
 * Saved Ask chat history for the signed-in user.
 *
 * Security / behavior notes:
 *  - Every read, write and delete is scoped by the server-resolved owner id.
 *    Client-supplied owner ids are never read, and another user's conversation
 *    is reported as 404.
 *  - PII is stripped before saving user questions, conversation titles and
 *    assistant answers (the ask module redacts model output first).
 *  - Each ask loads at most the last 6 owner-scoped persisted ChatMessages for
 *    follow-up reference resolution. Facts always come from current records,
 *    never from earlier assistant answers.
 *  - User questions are capped at 2,000 characters; assistant answers longer
 *    than 10,000 characters are stored and returned truncated with a visible
 *    "[truncated]" note.
 *  - Limits are hard caps with warnings, never automatic deletion: 20
 *    conversations per user and 100 messages per conversation.
 */

const { ApiError } = require('./http');
const { normalizeTimestamp, istToday } = require('./domain');
const { formatIstDateTime } = require('./resumes');
const store = require('./store');
const ask = require('./ask');

const MAX_CONVERSATIONS = 20;
const MAX_MESSAGES_PER_CONVERSATION = 100;
const RECENT_MESSAGE_LIMIT = 6;
const MAX_TITLE_LENGTH = 80;
const MAX_ASSISTANT_CONTENT_CHARS = 10000;
const TRUNCATION_NOTE = '\n\n[truncated]';
const MAX_QUESTION_LENGTH = ask.MAX_QUESTION_LENGTH;

function collapseText(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleError(message) {
  return new ApiError(400, 'VALIDATION_ERROR', message, [{ field: 'title', message }]);
}

function truncateTitle(text) {
  const clean = collapseText(text);
  if (clean.length <= MAX_TITLE_LENGTH) return clean;
  return `${clean.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

/** Derives a conversation title from the redacted first question (no model call). */
function buildTitleFromQuestion(question) {
  const clean = collapseText(ask.redactPii(question));
  if (!clean) return 'New chat';
  return truncateTitle(clean);
}

/** Validates and normalizes a user-supplied rename title. */
function validateTitle(raw) {
  if (raw === null || raw === undefined) throw titleError('Title is required.');
  if (typeof raw !== 'string') throw titleError('Title must be text.');
  const clean = collapseText(raw);
  if (!clean) throw titleError('Title is required.');
  if (clean.length > MAX_TITLE_LENGTH) {
    throw titleError(`Title must be ${MAX_TITLE_LENGTH} characters or fewer.`);
  }
  const redacted = collapseText(ask.redactPii(clean));
  return truncateTitle(redacted) || clean.slice(0, MAX_TITLE_LENGTH);
}

/** Validates, normalizes and PII-redacts a question before it is stored/sent. */
function sanitizeStoredQuestion(raw) {
  const normalized = ask.validateQuestionText(raw);
  const redacted = collapseText(ask.redactPii(normalized));
  const safe = redacted || normalized;
  return safe.slice(0, MAX_QUESTION_LENGTH).trim();
}

/** Caps assistant content at the column limit with a visible truncation note. */
function truncateAssistantContent(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw);
  if (text.length <= MAX_ASSISTANT_CONTENT_CHARS) {
    return { text, truncated: false };
  }
  const room = MAX_ASSISTANT_CONTENT_CHARS - TRUNCATION_NOTE.length;
  const cut = text.slice(0, room).replace(/[ \t\r\n]+$/g, '');
  return { text: `${cut}${TRUNCATION_NOTE}`, truncated: true };
}

function compareRowIds(a, b) {
  const left = String(a && a.ROWID !== undefined ? a.ROWID : '');
  const right = String(b && b.ROWID !== undefined ? b.ROWID : '');
  try {
    const x = BigInt(left);
    const y = BigInt(right);
    if (x === y) return 0;
    return x < y ? -1 : 1;
  } catch (err) {
    return left.localeCompare(right);
  }
}

function timestampMs(value) {
  const iso = normalizeTimestamp(value);
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

function messageRoleRank(row) {
  return row && row.role === 'assistant' ? 1 : 0;
}

function compareMessagesChronologically(a, b) {
  const left = a.created_at !== undefined ? a.created_at : a.CREATEDTIME;
  const right = b.created_at !== undefined ? b.created_at : b.CREATEDTIME;
  const diff = timestampMs(left) - timestampMs(right);
  if (diff !== 0) return diff;
  // Data Store ROWIDs are not guaranteed to increase with insert order, so a
  // same-timestamp turn must order the user question before its answer.
  const roleDiff = messageRoleRank(a) - messageRoleRank(b);
  if (roleDiff !== 0) return roleDiff;
  return compareRowIds(a, b);
}

/**
 * Computes second-precision IST timestamps that strictly order each turn's user
 * and assistant messages and keep later turns after earlier messages. Shared
 * timestamps cannot be ordered reliably by ROWID because Catalyst ROWIDs are
 * not monotonic with insertion order.
 */
function nextTurnTimestamps(priorMessages, now) {
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  let latestMs = 0;
  for (const row of Array.isArray(priorMessages) ? priorMessages : []) {
    const ms = timestampMs(row && row.created_at !== undefined ? row.created_at : row && row.CREATEDTIME);
    if (ms > latestMs) latestMs = ms;
  }
  const baseMs = latestMs > 0 ? Math.max(safeNowMs, latestMs + 1000) : safeNowMs;
  return {
    userCreatedAt: formatIstDateTime(new Date(baseMs)),
    assistantCreatedAt: formatIstDateTime(new Date(baseMs + 1000)),
  };
}

function serializeMessage(row) {
  const created = row && row.created_at !== undefined ? row.created_at : row && row.CREATEDTIME;
  return {
    id: String(row.ROWID),
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: String(row.content === null || row.content === undefined ? '' : row.content),
    createdAt: normalizeTimestamp(created),
  };
}

function serializeConversation(row, options = {}) {
  const createdAtRaw =
    row.created_at !== undefined && row.created_at !== null
      ? row.created_at
      : row.CREATEDTIME;
  const lastRaw =
    options.lastActivityAt !== undefined && options.lastActivityAt !== null
      ? options.lastActivityAt
      : createdAtRaw;
  const out = {
    id: String(row.ROWID),
    title: row.title ? String(row.title) : 'New chat',
    applicationId:
      row.application_id !== null && row.application_id !== undefined && String(row.application_id) !== ''
        ? String(row.application_id)
        : null,
    createdAt: normalizeTimestamp(createdAtRaw),
    lastActivityAt: normalizeTimestamp(lastRaw),
  };
  if (options.messageCount !== undefined) {
    out.messageCount = Math.max(0, Number(options.messageCount) || 0);
  }
  return out;
}

/** Converts persisted recent messages into question/answer turns for ask.js. */
function historyFromMessages(messages) {
  const ordered = (Array.isArray(messages) ? messages : [])
    .slice()
    .sort(compareMessagesChronologically);
  const turns = [];
  let pendingQuestion = null;
  for (const message of ordered) {
    const role = message && message.role === 'assistant' ? 'assistant' : 'user';
    const content = String(message && message.content !== null && message.content !== undefined ? message.content : '');
    if (role === 'user') {
      if (pendingQuestion !== null) turns.push({ question: pendingQuestion, answer: '' });
      pendingQuestion = content;
    } else if (pendingQuestion !== null) {
      turns.push({ question: pendingQuestion, answer: content });
      pendingQuestion = null;
    }
  }
  if (pendingQuestion !== null) turns.push({ question: pendingQuestion, answer: '' });
  return turns;
}

/* ------------------------------------------------------------------ */
/* Public operations (ownerId always resolved from the session)       */
/* ------------------------------------------------------------------ */

async function listConversations(adminApp, ownerId) {
  const owner = String(ownerId);
  const [rows, activity] = await Promise.all([
    store.fetchUserConversations(adminApp, owner),
    store.fetchConversationActivityMap(adminApp, owner),
  ]);
  const items = rows.map((row) => {
    const activityAt = activity.get(String(row.ROWID));
    return serializeConversation(row, {
      lastActivityAt: activityAt !== undefined ? activityAt : row.created_at,
    });
  });
  items.sort(
    (a, b) =>
      timestampMs(b.lastActivityAt) - timestampMs(a.lastActivityAt) ||
      timestampMs(b.createdAt) - timestampMs(a.createdAt) ||
      -compareRowIds({ ROWID: a.id }, { ROWID: b.id })
  );
  return { conversations: items };
}

async function getConversation(adminApp, ownerId, conversationId) {
  const owner = String(ownerId);
  const row = await store.fetchOwnedConversationRow(adminApp, owner, conversationId);
  const messageRows = await store.fetchConversationMessages(adminApp, owner, String(row.ROWID));
  messageRows.sort(compareMessagesChronologically);
  const messages = messageRows.map(serializeMessage);
  const lastActivityAt =
    messageRows.length > 0
      ? messageRows[messageRows.length - 1].created_at !== undefined
        ? messageRows[messageRows.length - 1].created_at
        : messageRows[messageRows.length - 1].CREATEDTIME
      : row.created_at;
  return {
    conversation: serializeConversation(row, {
      lastActivityAt,
      messageCount: messages.length,
    }),
    messages,
  };
}

async function renameConversation(adminApp, ownerId, conversationId, rawTitle) {
  const title = validateTitle(rawTitle);
  const owner = String(ownerId);
  const row = await store.fetchOwnedConversationRow(adminApp, owner, conversationId);
  const updated = await store.updateConversationTitle(adminApp, row, title);
  const messageRows = await store.fetchConversationMessages(adminApp, owner, String(row.ROWID));
  messageRows.sort(compareMessagesChronologically);
  const lastRow = messageRows.length > 0 ? messageRows[messageRows.length - 1] : null;
  const lastActivityAt = lastRow
    ? lastRow.created_at !== undefined
      ? lastRow.created_at
      : lastRow.CREATEDTIME
    : updated.created_at;
  return {
    conversation: serializeConversation(updated, { lastActivityAt }),
  };
}

async function deleteConversation(adminApp, ownerId, conversationId) {
  const owner = String(ownerId);
  const row = await store.fetchOwnedConversationRow(adminApp, owner, conversationId);
  // Only the conversation row is deleted here; the FK ON DELETE CASCADE
  // removes its ChatMessages.
  await store.deleteConversation(adminApp, row);
  return { deleted: true, id: String(row.ROWID) };
}

function messageLimitError(conversationId) {
  return new ApiError(
    409,
    'CONVERSATION_MESSAGE_LIMIT',
    `This conversation has reached the ${MAX_MESSAGES_PER_CONVERSATION}-message limit. Start a new chat to keep asking.`,
    {
      conversationId: String(conversationId),
      limit: MAX_MESSAGES_PER_CONVERSATION,
    }
  );
}

function conversationLimitError() {
  return new ApiError(
    409,
    'CONVERSATION_LIMIT',
    `You have reached the ${MAX_CONVERSATIONS}-conversation limit. Delete a conversation before starting a new one.`,
    { limit: MAX_CONVERSATIONS }
  );
}

/**
 * Answers a question and saves the user question + assistant answer.
 * A missing conversationId starts a new conversation (subject to the cap);
 * an existing conversationId must belong to the authenticated owner.
 */
async function askInConversation({
  adminApp,
  ownerId,
  rawQuestion,
  conversationId,
  generate,
  today = istToday(),
  now = new Date(),
} = {}) {
  if (!adminApp) throw new Error('askInConversation requires adminApp.');
  if (!ownerId) throw new Error('askInConversation requires an ownerId.');

  const owner = String(ownerId);
  const question = sanitizeStoredQuestion(rawQuestion);

  const hasConversation =
    conversationId !== undefined && conversationId !== null && String(conversationId).trim() !== '';

  let existingConversation = null;
  let priorMessages = [];
  if (hasConversation) {
    if (typeof conversationId !== 'string' && typeof conversationId !== 'number') {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Conversation id is invalid.', [
        { field: 'conversationId', message: 'Conversation id is invalid.' },
      ]);
    }
    const requestedId = String(conversationId).trim();
    existingConversation = await store.fetchOwnedConversationRow(adminApp, owner, requestedId);
    const messageRows = await store.fetchConversationMessages(
      adminApp,
      owner,
      String(existingConversation.ROWID)
    );
    messageRows.sort(compareMessagesChronologically);
    priorMessages = messageRows;
    if (priorMessages.length + 2 > MAX_MESSAGES_PER_CONVERSATION) {
      throw messageLimitError(existingConversation.ROWID);
    }
  } else {
    const rows = await store.fetchUserConversations(adminApp, owner);
    if (rows.length >= MAX_CONVERSATIONS) throw conversationLimitError();
  }

  const recentMessages = priorMessages.slice(-RECENT_MESSAGE_LIMIT);
  const history = historyFromMessages(recentMessages);
  const contextApplicationId =
    existingConversation && existingConversation.application_id
      ? String(existingConversation.application_id)
      : null;

  const result = await ask.answerQuestion({
    adminApp,
    ownerId: owner,
    question,
    history,
    contextApplicationId,
    generate,
    today,
    now,
  });

  const assistant = truncateAssistantContent(result.answer);
  const { userCreatedAt, assistantCreatedAt } = nextTurnTimestamps(priorMessages, now);
  const matchedApplicationId =
    result.matchedApplicationId !== null && result.matchedApplicationId !== undefined
      ? String(result.matchedApplicationId)
      : null;

  let conversationRow = existingConversation;
  let createdConversation = false;
  if (!conversationRow) {
    conversationRow = await store.createConversation(adminApp, owner, {
      title: buildTitleFromQuestion(question),
      applicationId: matchedApplicationId,
      createdAt: userCreatedAt,
    });
    createdConversation = true;
  } else if (
    matchedApplicationId &&
    String(conversationRow.application_id || '') !== matchedApplicationId
  ) {
    try {
      conversationRow = await store.updateConversationApplication(
        adminApp,
        conversationRow,
        matchedApplicationId
      );
    } catch (err) {
      console.error(
        'askInConversation: failed to link conversation application:',
        err && err.message
      );
    }
  }

  let userRow = null;
  let assistantRow = null;
  try {
    userRow = await store.createChatMessage(adminApp, owner, {
      conversationId: String(conversationRow.ROWID),
      role: 'user',
      content: question,
      createdAt: userCreatedAt,
    });
    assistantRow = await store.createChatMessage(adminApp, owner, {
      conversationId: String(conversationRow.ROWID),
      role: 'assistant',
      content: assistant.text,
      createdAt: assistantCreatedAt,
    });
  } catch (err) {
    if (userRow) {
      try {
        await store.deleteChatMessageRow(adminApp, userRow);
      } catch (cleanupErr) {
        console.error(
          'askInConversation: failed to clean up user message:',
          cleanupErr && cleanupErr.message
        );
      }
    }
    if (createdConversation) {
      try {
        await store.deleteConversation(adminApp, conversationRow);
      } catch (cleanupErr) {
        console.error(
          'askInConversation: failed to clean up new conversation:',
          cleanupErr && cleanupErr.message
        );
      }
    }
    if (err instanceof ApiError) throw err;
    console.error('askInConversation: failed to save messages:', err && err.message);
    throw new ApiError(500, 'CHAT_SAVE_FAILED', 'Could not save this chat message. Please try again.');
  }

  const response = {
    answer: assistant.text,
    truncated: assistant.truncated,
    sources: Array.isArray(result.sources) ? result.sources : [],
    modelCalled: Boolean(result.modelCalled),
    estimatedInputTokens: result.estimatedInputTokens,
    usage: result.usage,
    conversation: serializeConversation(conversationRow, {
      lastActivityAt: assistantCreatedAt,
      messageCount: priorMessages.length + 2,
    }),
    userMessage: serializeMessage(userRow),
    assistantMessage: serializeMessage(assistantRow),
  };
  if (result.clarification) response.clarification = result.clarification;
  return response;
}

module.exports = {
  MAX_CONVERSATIONS,
  MAX_MESSAGES_PER_CONVERSATION,
  RECENT_MESSAGE_LIMIT,
  MAX_TITLE_LENGTH,
  MAX_QUESTION_LENGTH,
  MAX_ASSISTANT_CONTENT_CHARS,
  TRUNCATION_NOTE,
  buildTitleFromQuestion,
  validateTitle,
  sanitizeStoredQuestion,
  truncateAssistantContent,
  historyFromMessages,
  serializeConversation,
  serializeMessage,
  listConversations,
  getConversation,
  renameConversation,
  deleteConversation,
  askInConversation,
};

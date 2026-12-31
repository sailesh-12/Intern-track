import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  LogOut,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Dots, Stripe, Wordmark } from '../components/Chrome';
import ConfirmDialog from '../components/dashboard/ConfirmDialog';
import { api, ApiClientError } from '../lib/api';
import { fetchSession, signOut } from '../lib/auth';
import { clearToken } from '../lib/session';
import { formatTimestamp } from '../lib/format';
import { openResumeDownload, validateResumeFile } from '../lib/resumeDownload';

const MAX_LABEL_LENGTH = 255;

export default function Resumes() {
  const navigate = useNavigate();

  /* ------------------------------ Session ------------------------------ */
  const [boot, setBoot] = useState('checking'); // checking | ready
  const [user, setUser] = useState(null);

  /* ------------------------------- Resumes ----------------------------- */
  const [resumes, setResumes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  /* ------------------------------- Upload ------------------------------ */
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadLabel, setUploadLabel] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const uploadInputRef = useRef(null);

  /* ------------------------------- Rename ------------------------------ */
  const [editingId, setEditingId] = useState(null);
  const [editLabel, setEditLabel] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState('');

  /* ------------------------------ Download ----------------------------- */
  const [downloadingId, setDownloadingId] = useState(null);

  /* ------------------------------- Delete ------------------------------ */
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  /* ------------------------------- Toasts ------------------------------ */
  const [toasts, setToasts] = useState([]);
  const toastIdRef = useRef(0);

  const handleUnauthorized = useCallback(() => {
    clearToken();
    navigate('/login', { replace: true });
  }, [navigate]);

  const pushToast = useCallback((message, tone = 'success') => {
    const id = (toastIdRef.current += 1);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(
      () => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id));
      },
      tone === 'error' ? 6500 : 4200
    );
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  /* -------------------------------- Auth ------------------------------- */
  useEffect(() => {
    document.title = 'My resumes — InternTrack';
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const session = await fetchSession();
      if (!alive) return;
      if (!session) {
        navigate('/login', { replace: true });
        return;
      }
      setUser(session);
      setBoot('ready');
    })();
    return () => {
      alive = false;
    };
  }, [navigate]);

  /* ------------------------------- Loader ------------------------------ */
  const loadResumes = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await api.listResumes();
      setResumes(Array.isArray(res.resumes) ? res.resumes : []);
      setLoadError('');
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      setLoadError((err && err.message) || 'Could not load your resumes.');
    } finally {
      setLoading(false);
    }
  }, [handleUnauthorized]);

  useEffect(() => {
    if (boot === 'ready') loadResumes();
  }, [boot, loadResumes]);

  /* --------------------------- Body scroll lock ------------------------ */
  const overlayOpen = Boolean(deleteTarget);
  useEffect(() => {
    if (!overlayOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [overlayOpen]);

  /* ------------------------------ Handlers ----------------------------- */
  const handleFileChange = (event) => {
    const file = event.target.files && event.target.files[0] ? event.target.files[0] : null;
    setUploadFile(file);
    setUploadError(file ? validateResumeFile(file) : '');
    setUploadNotice('');
  };

  const handleUpload = async (event) => {
    event.preventDefault();
    if (uploading) return;
    const fileError = uploadFile ? validateResumeFile(uploadFile) : 'Choose a PDF file to upload.';
    if (fileError) {
      setUploadError(fileError);
      return;
    }
    if (uploadLabel.trim().length > MAX_LABEL_LENGTH) {
      setUploadError(`Label must be ${MAX_LABEL_LENGTH} characters or fewer.`);
      return;
    }

    setUploading(true);
    setUploadError('');
    setUploadNotice('');
    try {
      const res = await api.uploadResume(uploadFile, uploadLabel.trim());
      const saved = res && res.resume;
      if (saved && saved.id) {
        setResumes((prev) => [saved, ...prev.filter((item) => String(item.id) !== String(saved.id))]);
      }
      setUploadFile(null);
      setUploadLabel('');
      if (uploadInputRef.current) uploadInputRef.current.value = '';
      setUploadNotice(
        res && res.warning
          ? `Resume uploaded. ${res.warning}`
          : `${saved && saved.label ? saved.label : 'Resume'} uploaded.`
      );
      pushToast(`${saved && saved.label ? saved.label : 'Resume'} uploaded.`);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      let message = (err && err.message) || 'Could not upload the resume. Please try again.';
      if (err && Array.isArray(err.details) && err.details.length) {
        const first = err.details.find((detail) => detail && detail.message);
        if (first) message = first.message;
      }
      setUploadError(message);
    } finally {
      setUploading(false);
    }
  };

  const startRename = (resume) => {
    setEditingId(String(resume.id));
    setEditLabel(resume.label || '');
    setRenameError('');
  };

  const cancelRename = () => {
    if (renameBusy) return;
    setEditingId(null);
    setEditLabel('');
    setRenameError('');
  };

  const saveRename = async (resume) => {
    if (renameBusy) return;
    const label = editLabel.trim().replace(/\s+/g, ' ');
    if (!label) {
      setRenameError('Label is required.');
      return;
    }
    if (label.length > MAX_LABEL_LENGTH) {
      setRenameError(`Label must be ${MAX_LABEL_LENGTH} characters or fewer.`);
      return;
    }
    setRenameBusy(true);
    setRenameError('');
    try {
      const res = await api.renameResume(resume.id, label);
      const updated = res && res.resume;
      setResumes((prev) =>
        prev.map((item) =>
          String(item.id) === String(resume.id)
            ? { ...item, ...(updated || {}), label: (updated && updated.label) || label }
            : item
        )
      );
      setEditingId(null);
      setEditLabel('');
      pushToast('Resume renamed.');
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiClientError && err.status === 404) {
        setResumes((prev) => prev.filter((item) => String(item.id) !== String(resume.id)));
        setEditingId(null);
        pushToast('That resume was already removed.', 'error');
        return;
      }
      let message = (err && err.message) || 'Could not rename the resume. Please try again.';
      if (err && Array.isArray(err.details) && err.details.length) {
        const first = err.details.find((detail) => detail && detail.message);
        if (first) message = first.message;
      }
      setRenameError(message);
    } finally {
      setRenameBusy(false);
    }
  };

  const handleDownload = async (resume) => {
    if (downloadingId) return;
    setDownloadingId(String(resume.id));
    try {
      await openResumeDownload(resume.id);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      pushToast((err && err.message) || 'Could not download the resume. Please try again.', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  const cancelDelete = () => {
    if (!deleting) setDeleteTarget(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget;
    setDeleting(true);
    try {
      await api.deleteResume(target.id);
      setResumes((prev) => prev.filter((item) => String(item.id) !== String(target.id)));
      if (editingId && String(editingId) === String(target.id)) {
        setEditingId(null);
        setEditLabel('');
      }
      setDeleteTarget(null);
      pushToast(`${target.label || 'Resume'} deleted.`);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      if (err instanceof ApiClientError && err.status === 404) {
        setResumes((prev) => prev.filter((item) => String(item.id) !== String(target.id)));
        setDeleteTarget(null);
        pushToast('That resume was already removed.');
        return;
      }
      pushToast((err && err.message) || 'Could not delete the resume. Please try again.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  /* ---------------------------- Boot screen ---------------------------- */
  if (boot !== 'ready') {
    return (
      <div className="flex min-h-screen flex-col bg-parchment">
        <Stripe />
        <main className="flex flex-1 items-center justify-center px-6 py-16">
          <div className="flex flex-col items-center gap-3 text-mute" role="status">
            <Loader2 size={30} className="animate-spin" aria-hidden="true" />
            <p className="text-sm font-medium">Opening your resumes…</p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-parchment text-ink">
      <Stripe />

      {/* ------------------------------ Header ---------------------------- */}
      <header className="sticky top-0 z-30 border-b-2 border-ink bg-parchment/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Wordmark to="/dashboard" />
            <span className="hidden border-2 border-ink bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide sm:inline-block">
              Resumes
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/dashboard" className="btn btn-light btn-press px-3 py-2 text-xs" title="Back to dashboard">
              <ArrowLeft size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Dashboard</span>
              <span className="sr-only sm:hidden">Back to dashboard</span>
            </Link>
            <button
              type="button"
              onClick={signOut}
              className="btn btn-light btn-press px-3 py-2 text-xs"
              title="Sign out"
            >
              <LogOut size={15} aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
              <span className="sr-only sm:hidden">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 md:py-8">
        <div className="max-w-2xl">
          <p className="eyebrow mb-1.5">Private to your account</p>
          <h1 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">My resumes</h1>
          <p className="mt-2 text-sm leading-relaxed text-mute md:text-base">
            Upload PDF resumes once and attach them to any application
            {user && user.email ? (
              <>
                {' '}
                on <strong className="break-all text-ink">{user.email}</strong>
              </>
            ) : null}
            . Files are stored privately and served through short-lived download links.
          </p>
        </div>

        <div className="mt-6 space-y-6">
          {/* ----------------------------- Upload -------------------------- */}
          <section aria-labelledby="upload-title" className="border-2 border-ink bg-white shadow-hard-sm">
            <header className="flex items-center justify-between gap-3 border-b-2 border-ink px-5 py-4">
              <div className="flex items-center gap-3">
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center border-2 border-ink bg-mustard text-ink"
                  aria-hidden="true"
                >
                  <Upload size={18} />
                </span>
                <div>
                  <h2 id="upload-title" className="font-display text-xl font-semibold leading-tight tracking-tight">
                    Upload a resume
                  </h2>
                  <p className="text-xs text-mute">PDF only, 2 MB max. Text is extracted for future AI features.</p>
                </div>
              </div>
              <Dots />
            </header>

            <form onSubmit={handleUpload} noValidate className="px-5 py-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="resume-file" className="label">
                    PDF file <span className="text-brick">*</span>
                  </label>
                  <input
                    ref={uploadInputRef}
                    id="resume-file"
                    name="file"
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={handleFileChange}
                    disabled={uploading}
                    aria-invalid={uploadError ? 'true' : 'false'}
                    className="block w-full cursor-pointer border-2 border-ink bg-parchment/40 text-xs font-medium text-ink file:mr-3 file:cursor-pointer file:border-0 file:border-r-2 file:border-ink file:bg-mustard file:px-3 file:py-2.5 file:text-xs file:font-semibold file:text-ink disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  {uploadFile ? (
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-mute">
                      <FileText size={13} className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{uploadFile.name}</span>
                      <span className="shrink-0">· {Math.max(1, Math.round(uploadFile.size / 1024))} KB</span>
                    </p>
                  ) : (
                    <p className="mt-1.5 text-xs text-mute">Choose a PDF file up to 2 MB.</p>
                  )}
                </div>
                <div>
                  <label htmlFor="resume-label" className="label">
                    Label <span className="font-normal normal-case tracking-normal text-mute">(optional)</span>
                  </label>
                  <input
                    id="resume-label"
                    name="label"
                    type="text"
                    value={uploadLabel}
                    onChange={(event) => {
                      setUploadLabel(event.target.value);
                      if (uploadError) setUploadError('');
                      if (uploadNotice) setUploadNotice('');
                    }}
                    disabled={uploading}
                    maxLength={MAX_LABEL_LENGTH}
                    placeholder="e.g. Software Engineer CV"
                    className="field"
                  />
                  <p className="mt-1.5 text-xs text-mute">Defaults to the file name if left blank.</p>
                </div>
              </div>

              {uploadError ? (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 border-2 border-brick bg-brick/10 px-3 py-2.5 text-sm font-medium text-brick"
                >
                  <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{uploadError}</span>
                </div>
              ) : null}

              {uploadNotice ? (
                <div
                  role="status"
                  className="mt-4 flex items-start gap-2 border-2 border-forest bg-forest/10 px-3 py-2.5 text-sm font-medium text-forest"
                >
                  <CheckCircle2 size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{uploadNotice}</span>
                </div>
              ) : null}

              <div className="mt-5 flex justify-end border-t-2 border-ink/15 pt-4">
                <button type="submit" disabled={uploading || !uploadFile} className="btn btn-dark btn-press px-5 py-2.5 text-xs">
                  {uploading ? (
                    <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Upload size={15} aria-hidden="true" />
                  )}
                  {uploading ? 'Uploading…' : 'Upload resume'}
                </button>
              </div>
            </form>
          </section>

          {/* ------------------------------ List --------------------------- */}
          <section aria-labelledby="list-title" className="border-2 border-ink bg-white shadow-hard-sm">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink px-5 py-4">
              <div className="flex items-center gap-3">
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center border-2 border-ink bg-tang text-white"
                  aria-hidden="true"
                >
                  <FileText size={18} />
                </span>
                <div>
                  <h2 id="list-title" className="font-display text-xl font-semibold leading-tight tracking-tight">
                    Saved resumes
                  </h2>
                  <p className="text-xs text-mute">
                    {loading
                      ? 'Loading your resumes…'
                      : `${resumes.length} ${resumes.length === 1 ? 'resume' : 'resumes'} · newest first`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => loadResumes()}
                disabled={loading}
                className="btn btn-light btn-press px-3 py-2 text-xs"
                title="Refresh resumes"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Refresh
              </button>
            </header>

            {loadError ? (
              <div className="m-4 flex flex-col items-start gap-3 border-2 border-brick bg-brick/10 p-4 text-sm sm:m-5 sm:flex-row sm:items-center sm:justify-between">
                <span role="alert" className="flex items-start gap-2 font-medium text-brick">
                  <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
                  {loadError}
                </span>
                <button type="button" onClick={() => loadResumes()} className="btn btn-light btn-press shrink-0 px-4 py-2 text-xs">
                  <RefreshCw size={14} aria-hidden="true" /> Try again
                </button>
              </div>
            ) : loading && resumes.length === 0 ? (
              <div className="space-y-3 px-5 py-5" role="status" aria-label="Loading resumes">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={index} className="flex animate-pulse items-center justify-between gap-4 border-b-2 border-parchment pb-3 last:border-b-0">
                    <div className="flex flex-1 items-center gap-3">
                      <div className="h-10 w-10 border-2 border-ink/10 bg-ink/5" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 w-44 bg-ink/10" />
                        <div className="h-2.5 w-56 bg-ink/10" />
                      </div>
                    </div>
                    <div className="h-8 w-24 shrink-0 bg-ink/10" />
                  </div>
                ))}
              </div>
            ) : resumes.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
                <span className="grid h-11 w-11 place-items-center border-2 border-ink bg-parchment" aria-hidden="true">
                  <FileText size={20} />
                </span>
                <p className="max-w-md text-sm leading-relaxed text-mute">
                  No resumes yet. Upload a PDF above, then attach it while logging or editing an application.
                </p>
              </div>
            ) : (
              <ul className={loading ? 'opacity-60 transition-opacity' : ''}>
                {resumes.map((resume) => {
                  const isEditing = editingId !== null && String(editingId) === String(resume.id);
                  const isDownloading = downloadingId !== null && String(downloadingId) === String(resume.id);
                  const linked = Number(resume.linkedApplications) || 0;
                  return (
                    <li key={resume.id} className="border-b-2 border-parchment last:border-b-0">
                      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <span
                            className="grid h-10 w-10 shrink-0 place-items-center border-2 border-ink bg-parchment text-ink"
                            aria-hidden="true"
                          >
                            <FileText size={18} />
                          </span>
                          <div className="min-w-0 flex-1">
                            {isEditing ? (
                              <div>
                                <form
                                  onSubmit={(event) => {
                                    event.preventDefault();
                                    saveRename(resume);
                                  }}
                                  className="flex flex-col gap-2 sm:flex-row sm:items-center"
                                >
                                  <label htmlFor={`rename-${resume.id}`} className="sr-only">
                                    Resume label
                                  </label>
                                  <input
                                    id={`rename-${resume.id}`}
                                    type="text"
                                    value={editLabel}
                                    onChange={(event) => {
                                      setEditLabel(event.target.value);
                                      if (renameError) setRenameError('');
                                    }}
                                    disabled={renameBusy}
                                    maxLength={MAX_LABEL_LENGTH}
                                    autoFocus
                                    className="field max-w-sm !py-1.5 text-sm"
                                  />
                                  <div className="flex shrink-0 items-center gap-2">
                                    <button
                                      type="submit"
                                      disabled={renameBusy}
                                      className="btn btn-dark btn-press px-3 py-1.5 text-xs"
                                    >
                                      {renameBusy ? (
                                        <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                                      ) : (
                                        <Save size={13} aria-hidden="true" />
                                      )}
                                      {renameBusy ? 'Saving…' : 'Save'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={cancelRename}
                                      disabled={renameBusy}
                                      className="btn btn-light btn-press px-3 py-1.5 text-xs"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </form>
                                {renameError ? (
                                  <p role="alert" className="mt-1.5 flex items-start gap-1 text-xs font-medium text-brick">
                                    <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                                    <span>{renameError}</span>
                                  </p>
                                ) : null}
                              </div>
                            ) : (
                              <>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="break-words font-display text-base font-semibold leading-tight">
                                    {resume.label}
                                  </span>
                                  {linked > 0 ? (
                                    <span className="chip border-ink bg-white px-2 py-0.5 text-[10px]">
                                      Linked to {linked} {linked === 1 ? 'application' : 'applications'}
                                    </span>
                                  ) : (
                                    <span className="chip border-ink/30 bg-parchment px-2 py-0.5 text-[10px] text-mute">
                                      Not linked
                                    </span>
                                  )}
                                  {!resume.hasText ? (
                                    <span
                                      className="chip border-ink bg-mustard px-2 py-0.5 text-[10px] text-ink"
                                      title="No selectable text was found — this may be a scanned PDF."
                                    >
                                      No text extracted
                                    </span>
                                  ) : null}
                                </div>
                                <p className="mt-1 text-xs text-mute">
                                  Uploaded {resume.uploadedAt ? formatTimestamp(resume.uploadedAt) : 'recently'}
                                  {resume.hasText ? ' · Text extracted' : ''}
                                </p>
                              </>
                            )}
                          </div>
                        </div>

                        {!isEditing ? (
                          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                            <button
                              type="button"
                              onClick={() => handleDownload(resume)}
                              disabled={isDownloading}
                              className="btn btn-dark btn-press px-3 py-2 text-xs"
                              title="Download PDF"
                            >
                              {isDownloading ? (
                                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                              ) : (
                                <Download size={14} aria-hidden="true" />
                              )}
                              {isDownloading ? 'Preparing…' : 'Download'}
                            </button>
                            <button
                              type="button"
                              onClick={() => startRename(resume)}
                              className="btn btn-light btn-press px-3 py-2 text-xs"
                              title="Rename resume"
                            >
                              <Pencil size={14} aria-hidden="true" /> Rename
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(resume)}
                              className="btn btn-light btn-press px-3 py-2 text-xs text-brick hover:border-brick hover:bg-brick hover:text-white"
                              title="Delete resume"
                            >
                              <Trash2 size={14} aria-hidden="true" /> Delete
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <p className="mt-6 max-w-3xl text-xs leading-relaxed text-mute">
          Deleting a resume removes the file permanently. Applications that used it stay in your tracker and simply
          lose the resume link. Downloads use a signed link that expires after 60 seconds.
        </p>
      </main>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this resume?"
        message={
          deleteTarget
            ? `“${deleteTarget.label}” will be permanently deleted. ${
                Number(deleteTarget.linkedApplications) > 0
                  ? `${deleteTarget.linkedApplications} linked ${
                      Number(deleteTarget.linkedApplications) === 1 ? 'application' : 'applications'
                    } will stay in your tracker but lose the resume link. `
                  : ''
              }This can’t be undone.`
            : ''
        }
        confirmLabel="Delete resume"
        busy={deleting}
        onCancel={cancelDelete}
        onConfirm={confirmDelete}
      />

      {/* ------------------------------- Toasts -------------------------- */}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-4 z-[80] flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6"
        aria-live="polite"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`animate-toast pointer-events-auto flex max-w-sm items-start gap-2.5 border-2 border-ink px-4 py-3 text-sm font-medium shadow-hard-sm ${
              toast.tone === 'error' ? 'bg-brick text-white' : 'bg-white text-ink'
            }`}
          >
            {toast.tone === 'error' ? (
              <AlertCircle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-forest" aria-hidden="true" />
            )}
            <span className="leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="ml-1 shrink-0 opacity-70 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

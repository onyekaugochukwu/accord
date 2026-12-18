import { useEffect, useState } from 'react';
import type { KbDocument, KbSearchResult, ProvidersMap } from '../types';
import { api, errorMessage } from '../lib/api';
import { extractPdf, transcribeMedia } from '../lib/extract';
import { chunkText, fmtClock, type TextChunk } from '../lib/text';
import { fileLimits, tooLargeMessage, uploadFile } from '../lib/files';
import { parseVtt, transcriptChunks, type Transcript } from '../lib/recording';
import { fmtRelative, safeUrl } from '../lib/format';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useI18n } from '../i18n';
import { TagPicker } from './CreateModals';

type AddMode = 'text' | 'pdf' | 'transcript' | 'media' | 'url';

const MAX_TRANSCRIPT_BYTES = 10 * 1024 * 1024;

export function KbModal({
  canManage,
  onClose,
  onNotice,
  onOpenSettings,
}: {
  canManage: boolean;
  onClose: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
  onOpenSettings: () => void;
}) {
  const { t } = useI18n();
  const [documents, setDocuments] = useState<KbDocument[]>([]);
  const [reindexing, setReindexing] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [syncEnabled, setSyncEnabled] = useState(false);
  const [syncInterval, setSyncInterval] = useState('24');
  const [tags, setTags] = useState<string[]>([]);
  const [providers, setProviders] = useState<ProvidersMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<AddMode>('text');

  const [title, setTitle] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [chunks, setChunks] = useState<TextChunk[]>([]);
  const [fileLabel, setFileLabel] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [keepNames, setKeepNames] = useState(false);
  const [recordingUrl, setRecordingUrl] = useState('');
  const [mediaType, setMediaType] = useState<'audio' | 'video'>('audio');
  const [extractStatus, setExtractStatus] = useState('');
  const [extractProgress, setExtractProgress] = useState(0);
  const [extracting, setExtracting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<KbSearchResult[] | null>(null);
  const [semantic, setSemantic] = useState(false);

  async function loadDocs() {
    try {
      const result = await api<{ documents: KbDocument[]; tags: string[] }>('/kb/documents');
      setDocuments(result.documents);
      setTags(result.tags);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDocs();
    if (canManage) {
      api<ProvidersMap>('/admin/providers')
        .then(setProviders)
        .catch(() => undefined);
    }
  }, [canManage]);

  function resetForm() {
    setTitle('');
    setSelectedTags([]);
    setText('');
    setUrl('');
    setChunks([]);
    setFileLabel('');
    setPdfFile(null);
    setTranscript(null);
    setKeepNames(false);
    setRecordingUrl('');
    setExtractStatus('');
    setExtractProgress(0);
    setError('');
  }

  async function handlePdf(file: File) {
    setExtracting(true);
    setError('');
    setExtractStatus('Reading PDF in your browser…');
    setExtractProgress(0);
    setFileLabel(file.name);
    setMediaType('audio');
    setChunks([]);
    setPdfFile(null);
    if (!title) setTitle(file.name.replace(/\.pdf$/i, ''));
    try {
      const extracted = await extractPdf(file, (percent) => setExtractProgress(percent));
      setChunks(extracted);
      setPdfFile(file);
      setExtractStatus(`Extracted ${extracted.length} chunks with page numbers.`);
    } catch (err) {
      setError(errorMessage(err));
      setExtractStatus('');
    } finally {
      setExtracting(false);
    }
  }

  async function handleTranscript(file: File) {
    setError('');
    setChunks([]);
    setTranscript(null);
    setKeepNames(false);
    setFileLabel(file.name);
    try {
      if (file.size > MAX_TRANSCRIPT_BYTES) throw new Error('This file is too large to be a transcript.');
      const parsed = parseVtt(await file.text());
      setTranscript(parsed);
      setChunks(transcriptChunks(parsed, false));
      if (!title) setTitle(file.name.replace(/(\.transcript)?\.vtt$/i, ''));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function handleMedia(file: File) {
    setExtracting(true);
    setError('');
    setExtractProgress(0);
    setExtractStatus('Decoding audio…');
    setFileLabel(file.name);
    setMediaType(file.type.startsWith('video') ? 'video' : 'audio');
    if (!title) setTitle(file.name.replace(/\.[^.]+$/, ''));
    try {
      const result = await transcribeMedia(
        file,
        (status) => setExtractStatus(status),
        (percent) => setExtractProgress(percent),
      );
      setChunks(result.chunks);
      setExtractStatus(
        `Transcribed ${result.segments.length} segments → ${result.chunks.length} chunks with timestamps.`,
      );
    } catch (err) {
      setError(errorMessage(err));
      setExtractStatus('');
    } finally {
      setExtracting(false);
    }
  }

  function handlePlainTextChunks() {
    setChunks(chunkText(text).map((value) => ({ text: value })));
    setFileLabel('');
    setExtractStatus(`Previewing ${chunkText(text).length} chunks.`);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'url') {
        await api('/kb/url', {
          body: {
            url,
            title: title || undefined,
            tags: selectedTags,
            syncEnabled,
            syncIntervalHours: Number(syncInterval) || 24,
          },
        });
      } else if (mode === 'text') {
        if (!text.trim()) throw new Error('Paste some text first');
        await api('/kb/documents', {
          body: { title, sourceType: 'text', tags: selectedTags, text },
        });
      } else {
        if (!chunks.length) throw new Error('Extract a document first');
        const recording = mode === 'transcript' || mode === 'media' ? recordingUrl.trim() : '';
        if (recording && !safeUrl(recording)) throw new Error('The recording link must start with https:// or http://');
        let fileId: string | undefined;
        if (mode === 'pdf' && pdfFile) {
          const tooLarge = tooLargeMessage(pdfFile, await fileLimits());
          // The text is still worth indexing when the original is too big to keep.
          if (tooLarge) onNotice(`${tooLarge} Its text was indexed, but citations will not open the PDF.`, 'warn');
          else fileId = (await uploadFile(pdfFile, { purpose: 'kb' })).fileId;
        }
        await api('/kb/documents', {
          body: {
            title,
            fileId,
            sourceType: mode === 'media' ? mediaType : mode,
            sourceUrl: recording || undefined,
            tags: selectedTags,
            chunks,
          },
        });
      }
      onNotice('Knowledge-base source added.', 'success');
      resetForm();
      await loadDocs();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function syncDocument(document: KbDocument) {
    setSyncing(document.id);
    try {
      const result = await api<{ chunks: number; embedded: number; warning?: string }>(
        `/kb/documents/${document.id}/sync`,
        { method: 'POST' },
      );
      onNotice(
        result.warning || `Source synced (${result.chunks} chunks).`,
        result.warning ? 'warn' : 'success',
      );
      await loadDocs();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setSyncing(null);
    }
  }

  async function toggleSync(document: KbDocument) {
    try {
      await api(`/kb/documents/${document.id}/sync`, {
        method: 'PATCH',
        body: { syncEnabled: !document.syncEnabled, syncIntervalHours: document.syncIntervalHours },
      });
      await loadDocs();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function reindexDocument(document: KbDocument) {
    setReindexing(document.id);
    try {
      await api(`/kb/documents/${document.id}/reindex`, { method: 'POST' });
      onNotice('Document re-indexed with the current embedding model.', 'success');
      await loadDocs();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    } finally {
      setReindexing(null);
    }
  }

  async function removeDocument(document: KbDocument) {
    if (!window.confirm(`Delete “${document.title}” and its ${document.chunkCount} chunks?`)) return;
    try {
      await api(`/kb/documents/${document.id}`, { method: 'DELETE' });
      onNotice('Document deleted.', 'success');
      await loadDocs();
    } catch (err) {
      onNotice(errorMessage(err), 'warn');
    }
  }

  async function runSearch(event: React.FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError('');
    try {
      const result = await api<{ results: KbSearchResult[]; semantic: boolean }>('/kb/search', {
        body: { query },
      });
      setResults(result.results);
      setSemantic(result.semantic);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSearching(false);
    }
  }

  const missingEmbeddings = documents.filter((document) => document.embeddedCount < document.chunkCount);
  const noEmbeddingProvider = providers && !providers.embedding;

  return (
    <Modal
      title={t('kb.title')}
      subtitle={t('kb.subtitle')}
      onClose={onClose}
      size="lg"
    >
      {canManage && noEmbeddingProvider ? (
        <div className="kb-warning">
          <Icon name="warn" size={16} />
          <div>
            No embedding provider is configured, so retrieval is keyword-only. Add one in{' '}
            <button className="link-btn" onClick={onOpenSettings}>
              workspace settings
            </button>
            .
          </div>
        </div>
      ) : missingEmbeddings.length ? (
        <div className="kb-warning">
          <Icon name="warn" size={16} />
          <div>
            {missingEmbeddings.length} document{missingEmbeddings.length === 1 ? '' : 's'} have chunks without
            embeddings. They are still searchable by keyword.
          </div>
        </div>
      ) : null}

      <div className="kb-layout">
        <section className="kb-list-panel">
          <div className="kb-section-head">
            <h3>{t('kb.sources')}</h3>
            <span className="muted small">{t('kb.total', { count: documents.length })}</span>
          </div>
          {loading ? (
            <div className="messages-loading">
              <span className="spinner" /> {t('common.loading')}
            </div>
          ) : documents.length ? (
            <div className="kb-docs">
              {documents.map((document) => (
                <div className="kb-doc" key={document.id}>
                  <div className="kb-doc-icon">{document.sourceType === 'transcript' ? 'VTT' : document.sourceType.slice(0, 3).toUpperCase()}</div>
                  <div className="kb-doc-main">
                    <div className="kb-doc-title">{document.title}</div>
                    <div className="kb-doc-meta">
                      {t('kb.chunksCount', { count: document.chunkCount })} · {t('kb.embeddedCount', { count: document.embeddedCount })} ·{' '}
                      v{document.version} · {fmtRelative(document.updatedAt || document.createdAt)} ·{' '}
                      {document.createdBy || 'admin'}
                      {document.updatedAt && Date.now() - document.updatedAt > 180 * 24 * 60 * 60_000 ? (
                        <span className="stale-badge">{t('kb.stale')}</span>
                      ) : null}
                      {document.sourceType === 'url' ? (
                        <span className={`stale-badge ${document.syncEnabled ? 'sync-on' : ''}`}>
                          {document.syncEnabled
                            ? t('kb.syncHours', { hours: document.syncIntervalHours }) + (document.lastSyncedAt ? ` · ${fmtRelative(document.lastSyncedAt)}` : '')
                            : t('kb.syncOff')}
                        </span>
                      ) : null}
                    </div>
                    <div className="kb-doc-tags">
                      {document.tags.map((tag) => (
                        <span className="tag-chip" key={tag}>
                          {tag}
                        </span>
                      ))}
                      {document.hasFile ? (
                        <a href={`/api/documents/${document.id}/file`} target="_blank" rel="noreferrer noopener" className="kb-doc-link">
                          <Icon name="file" size={12} /> PDF
                        </a>
                      ) : null}
                      {safeUrl(document.sourceUrl) ? (
                        <a href={safeUrl(document.sourceUrl)!} target="_blank" rel="noreferrer noopener" className="kb-doc-link">
                          <Icon name="link" size={12} /> {t('kb.source')}
                        </a>
                      ) : null}
                    </div>
                  </div>
                  {canManage ? (
                    <>
                      {document.sourceType === 'url' ? (
                        <>
                          <button
                            className="btn btn-ghost btn-small"
                            onClick={() => void toggleSync(document)}
                            title={t('kb.toggleSync')}
                          >
                            {document.syncEnabled ? t('kb.disableSync') : t('kb.enableSync')}
                          </button>
                          <button
                            className="btn btn-ghost btn-small"
                            onClick={() => void syncDocument(document)}
                            disabled={syncing === document.id}
                          >
                            {syncing === document.id ? t('kb.syncing') : t('kb.syncNow')}
                          </button>
                        </>
                      ) : null}
                      <button
                        className="btn btn-ghost btn-small"
                        onClick={() => void reindexDocument(document)}
                        disabled={reindexing === document.id}
                        title={t('kb.reembed')}
                      >
                        {reindexing === document.id ? t('kb.reindexing') : t('kb.reindex')}
                      </button>
                      <button className="icon-btn danger" onClick={() => void removeDocument(document)} title={t('kb.deleteSource')}>
                        <Icon name="trash" size={16} />
                      </button>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state small">
              <Icon name="book" size={24} />
              <p>{t('kb.noSources')}</p>
            </div>
          )}

          <div className="kb-search">
            <div className="kb-section-head">
              <h3>{t('kb.retrieval')}</h3>
              {results ? <span className="muted small">{semantic ? t('kb.hybrid') : t('kb.keywordOnly')}</span> : null}
            </div>
            <form onSubmit={runSearch} className="inline-form">
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('kb.testQuestion')}
              />
              <button className="btn btn-ghost btn-small" disabled={searching || !query.trim()}>
                {searching ? 'Searching…' : 'Search'}
              </button>
            </form>
            {results !== null ? (
              results.length ? (
                <div className="kb-results">
                  {results.map((result) => (
                    <div className="kb-result" key={result.label}>
                      <div className="kb-result-head">
                        <span className="cite-chip">[{result.label}]</span>
                        <span className="kb-result-title">{result.title}</span>
                        <span className="kb-result-score">
                          score {result.score.toFixed(4)}
                          {result.vectorScore !== null ? ` · vector ${result.vectorScore.toFixed(2)}` : ''}
                          {result.keywordRank ? ` · kw #${result.keywordRank}` : ''}
                        </span>
                      </div>
                      <div className="kb-result-meta">
                        {result.page ? `page ${result.page} · ` : ''}
                        {result.start !== undefined && result.start !== null ? `@ ${fmtClock(result.start)} · ` : ''}
                        {result.tags.join(', ')}
                      </div>
                      <p className="kb-result-excerpt">{result.excerpt}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted small">{t('kb.noMatches')}</p>
              )
            ) : null}
          </div>
        </section>

        {canManage ? (
        <section className="kb-add-panel">
          <div className="kb-section-head">
            <h3>{t('kb.addSource')}</h3>
          </div>
          <div className="kb-mode-tabs">
            {(
              [
                ['text', t('kb.textMode')],
                ['pdf', t('kb.pdfMode')],
                ['transcript', t('kb.transcriptMode')],
                ['media', t('kb.mediaMode')],
                ['url', t('kb.urlMode')],
              ] as [AddMode, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                className={mode === value ? 'on' : ''}
                onClick={() => {
                  setMode(value);
                  setError('');
                  setChunks([]);
                  setFileLabel('');
                  setTranscript(null);
                  setExtractStatus('');
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <form className="stack" onSubmit={submit}>
            {mode === 'url' ? (
              <>
                <label className="field">
                  <span>{t('kb.pageUrl')}</span>
                  <input
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder={t('kb.urlPlaceholder')}
                    type="url"
                  />
                  <small className="muted">
                    {t('kb.urlHelp')}
                  </small>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={syncEnabled}
                    onChange={(event) => setSyncEnabled(event.target.checked)}
                  />
                  <span>
                    <strong>{t('kb.keepSync')}</strong>
                    <small>{t('kb.keepSyncHelp')}</small>
                  </span>
                </label>
                {syncEnabled ? (
                  <label className="field">
                    <span>{t('kb.syncInterval')}</span>
                    <input
                      type="number"
                      min={1}
                      max={720}
                      value={syncInterval}
                      onChange={(event) => setSyncInterval(event.target.value)}
                    />
                  </label>
                ) : null}
              </>
            ) : null}

            <label className="field">
              <span>{t('kb.titleField')}</span>
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={mode === 'url' ? t('kb.titlePlaceholderUrl') : t('kb.titlePlaceholder')}
                maxLength={200}
                required={mode !== 'url'}
              />
            </label>

            <div className="field">
              <span>{t('kb.tagsField')}</span>
              <TagPicker knownTags={tags} selected={selectedTags} onChange={setSelectedTags} />
            </div>

            {mode === 'text' ? (
              <label className="field">
                <span>{t('kb.textField')}</span>
                <textarea
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onBlur={handlePlainTextChunks}
                  rows={8}
                  placeholder={t('kb.textPlaceholder')}
                />
                <small className="muted">
                  {t('kb.characters', { count: text.length.toLocaleString() })}
                </small>
              </label>
            ) : null}

            {mode === 'pdf' || mode === 'transcript' || mode === 'media' ? (
              <div className="kb-file-zone">
                <label className="file-pick">
                  <input
                    type="file"
                    accept={mode === 'pdf' ? 'application/pdf' : mode === 'transcript' ? '.vtt,text/vtt' : 'audio/*,video/*'}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      if (mode === 'pdf') void handlePdf(file);
                      else if (mode === 'transcript') void handleTranscript(file);
                      else void handleMedia(file);
                      event.target.value = '';
                    }}
                  />
                  <Icon name={mode === 'media' ? 'mic' : 'file'} size={22} />
                  <span>{mode === 'pdf' ? 'Choose a PDF' : mode === 'transcript' ? t('kb.chooseTranscript') : 'Choose audio or video'}</span>
                </label>
                <p className="muted small">
                  {mode === 'pdf'
                    ? 'Text and page numbers are extracted in your browser. The PDF is stored on the server so citations can open it at the right page.'
                    : mode === 'transcript'
                    ? t('kb.transcriptHelp')
                    : 'Whisper runs in a Web Worker. The first run downloads about 40 MB of model weights; audio is decoded locally and never uploaded. Timestamps become citations.'}
                </p>
                {fileLabel ? <div className="kb-file-label">{fileLabel}</div> : null}
                {extracting || extractStatus ? (
                  <div className="kb-progress">
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${extractProgress}%` }} />
                    </div>
                    <span className="muted small">{extractStatus}</span>
                  </div>
                ) : null}
                {chunks.length ? (
                  <div className="kb-extract-preview">
                    <strong>{chunks.length} chunks ready.</strong> First excerpt:{' '}
                    <span>{chunks[0]?.text.slice(0, 220)}…</span>
                  </div>
                ) : null}
                {transcript?.speakers.length ? (
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={keepNames}
                      onChange={(event) => {
                        setKeepNames(event.target.checked);
                        setChunks(transcriptChunks(transcript, event.target.checked));
                      }}
                    />
                    <span>
                      <strong>{t('kb.keepNames')}</strong>
                      <small>{t('kb.keepNamesHelp', { names: transcript.speakers.join(', ') })}</small>
                    </span>
                  </label>
                ) : null}
                {mode !== 'pdf' ? (
                  <label className="field">
                    <span>{t('kb.recordingUrl')}</span>
                    <input
                      type="url"
                      value={recordingUrl}
                      onChange={(event) => setRecordingUrl(event.target.value)}
                      placeholder="https://"
                      maxLength={2000}
                    />
                    <small className="muted">{t('kb.recordingHelp')}</small>
                  </label>
                ) : null}
              </div>
            ) : null}

            {error ? <div className="form-error">{error}</div> : null}

            <div className="form-actions">
              <button
                className="btn btn-primary"
                disabled={
                  busy ||
                  extracting ||
                  (mode === 'url' && !url.trim()) ||
                  (mode === 'text' && !text.trim()) ||
                  ((mode === 'pdf' || mode === 'transcript' || mode === 'media') && !chunks.length)
                }
              >
                {busy ? 'Indexing…' : 'Add to knowledge base'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={resetForm} disabled={busy}>
                Clear
              </button>
            </div>
          </form>
        </section>
        ) : null}
      </div>
    </Modal>
  );
}

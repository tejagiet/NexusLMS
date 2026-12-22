import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileText, X, ZoomIn, ZoomOut } from 'lucide-react';
import { getAuthHeaders, resolveMediaUrl } from './api';
import { ErrorMessage, Loading } from './ui';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export function InAppPdfViewer({
  title,
  url,
  onClose
}: {
  title: string;
  url: string;
  onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pageCount, setPageCount] = useState(0);
  const [scale, setScale] = useState(1.25);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function renderPdf() {
      setLoading(true);
      setError('');
      try {
        const resolved = resolveMediaUrl(url);
        const res = await fetch(resolved, { credentials: 'include', headers: getAuthHeaders() });
        if (!res.ok) {
          throw new Error(`Unable to open PDF (${res.status})`);
        }
        const buffer = await res.arrayBuffer();
        if (cancelled) return;
        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        const pdfDoc = await loadingTask.promise;
        if (cancelled) return;

        setPageCount(pdfDoc.numPages);
        const host = containerRef.current;
        if (!host) return;
        host.innerHTML = '';

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const availableWidth = Math.max(280, host.clientWidth - 24);

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
          if (cancelled) return;
          const page = await pdfDoc.getPage(pageNum);
          const unscaled = page.getViewport({ scale: 1 });
          const fitScale = (availableWidth / unscaled.width) * (scale / 1.25);
          const viewport = page.getViewport({ scale: fitScale });

          const wrapper = document.createElement('div');
          wrapper.style.margin = '0 auto 14px';
          wrapper.style.boxShadow = '0 4px 16px rgba(15, 23, 42, 0.14)';
          wrapper.style.borderRadius = '8px';
          wrapper.style.overflow = 'hidden';
          wrapper.style.background = '#ffffff';
          wrapper.style.width = `${Math.floor(viewport.width)}px`;

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.style.display = 'block';

          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            await page.render({ canvasContext: ctx, canvas, viewport }).promise;
          }
          wrapper.appendChild(canvas);
          host.appendChild(wrapper);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to open PDF document inside the app.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void renderPdf();
    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [url, scale]);

  return (
    <section
      className="panel stack"
      role="dialog"
      aria-label={title}
      style={{
        position: 'fixed',
        inset: 12,
        zIndex: 90,
        display: 'flex',
        flexDirection: 'column',
        maxWidth: 980,
        margin: '0 auto',
        boxShadow: '0 24px 60px rgba(15, 23, 42, 0.35)'
      }}
    >
      <div className="panel-head" style={{ marginBottom: 0, flexWrap: 'wrap', gap: 8 }}>
        <div className="inline">
          <FileText size={18} style={{ color: 'var(--accent)' }} />
          <div>
            <strong>{title}</strong>
            {pageCount > 0 && <small className="muted" style={{ display: 'block' }}>{pageCount} {pageCount === 1 ? 'page' : 'pages'}</small>}
          </div>
        </div>
        <div className="inline">
          <button type="button" className="secondary" onClick={() => setScale(s => Math.max(0.75, +(s - 0.25).toFixed(2)))} aria-label="Zoom out">
            <ZoomOut size={15} />
          </button>
          <span className="pill">{Math.round((scale / 1.25) * 100)}%</span>
          <button type="button" className="secondary" onClick={() => setScale(s => Math.min(2.5, +(s + 0.25).toFixed(2)))} aria-label="Zoom in">
            <ZoomIn size={15} />
          </button>
          <button type="button" className="primary" onClick={onClose}>
            <X size={15} /> Close
          </button>
        </div>
      </div>

      {loading && <Loading />}
      <ErrorMessage error={error ? new Error(error) : undefined} />
      <div
        ref={containerRef}
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 12,
          borderRadius: 10,
          background: '#e2e8f0'
        }}
      />
    </section>
  );
}

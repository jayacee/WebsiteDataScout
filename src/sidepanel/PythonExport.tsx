/** "Export as Python script": preview, copy and download a stand-alone scraper. */

import { useMemo, useState } from 'react';
import type { ExtractionConfig } from '../types/scrape-job';
import { generatePythonScript } from '../export/python-generator';
import { downloadFile } from '../export/json-exporter';

export function PythonExport({ config }: { config: ExtractionConfig | null | undefined }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const script = useMemo(() => (open && config ? generatePythonScript(config) : null), [open, config]);

  return (
    <>
      <button className="btn small" type="button" disabled={!config} onClick={() => setOpen(!open)} title="Generate a Python script that performs this extraction">
        {open ? 'Hide Python script' : 'Python script'}
      </button>
      {open && script && (
        <div className="stack" style={{ flexBasis: '100%' }}>
          <div className="small muted">
            {config?.mode === 'dom' ? (
              <>
                Needs <code>pip install beautifulsoup4</code>. Pages built with JavaScript need a browser-based scraper instead.
              </>
            ) : (
              <>Uses only the Python standard library. No cookies or tokens are included.</>
            )}
          </div>
          <pre className="code" style={{ maxHeight: 260 }}>
            {script.code.slice(0, 6000)}
            {script.code.length > 6000 ? '\n…' : ''}
          </pre>
          <div className="row">
            <button className="btn small primary" type="button" onClick={() => downloadFile(script.code, script.filename, 'text/x-python')}>
              Download {script.filename}
            </button>
            <button
              className="btn small"
              type="button"
              onClick={() =>
                void navigator.clipboard.writeText(script.code).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                })
              }
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import NepaliDate from 'nepali-date-converter';

const sectionIds = new Set([
  'economy',
  'government-tracker',
  'governance',
  'features',
  'pillars',
  'waves',
  'village',
  'volumes',
  'kpi',
  'finance',
  'fiscal-picture',
  'org',
  'risks',
  'roadmap',
  'live-monitor',
  'agri',
  'livestock',
  'tourism',
  'education',
  'migration',
  'resources',
  'conclusion',
  'nijiloot-reports',
  'account'
]);

function appendScript(source) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const sourcePath = source.getAttribute('src');
    for (const attribute of source.attributes) {
      if (attribute.name !== 'defer') {
        script.setAttribute(attribute.name, attribute.value);
      }
    }
    script.async = false;
    if (sourcePath) {
      script.addEventListener('load', resolve, { once: true });
      script.addEventListener('error', () => reject(new Error(`Unable to load ${sourcePath}`)), { once: true });
    } else {
      script.textContent = source.textContent;
    }
    document.body.append(script);
    if (!sourcePath) resolve();
  });
}

export default function LegacyPage() {
  const scriptsRef = useRef([]);
  const [loadError, setLoadError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [markup, setMarkup] = useState('');
  const location = useLocation();
  const normalizedPath = location.pathname.replace(/^\/|\/$/g, '');
  const sectionId = normalizedPath === 'reports'
    ? 'nijiloot-reports'
    : sectionIds.has(normalizedPath)
      ? normalizedPath
      : '';
  const shouldRedirectLinks = normalizedPath === 'links' || normalizedPath === 'links.html';

  useEffect(() => {
    const controller = new AbortController();
    let styleElement;

    async function loadLegacyPage() {
      try {
        window.NepaliDate = NepaliDate;
        const response = await fetch('/legacy-site.html', { signal: controller.signal });
        if (!response.ok) throw new Error(`Unable to load the website (${response.status}).`);
        const source = await response.text();
        const legacyDocument = new DOMParser().parseFromString(source, 'text/html');

        document.documentElement.lang = legacyDocument.documentElement.lang || 'ne';
        document.title = legacyDocument.title;
        styleElement = document.createElement('style');
        styleElement.textContent = [...legacyDocument.head.querySelectorAll('style')]
          .map(style => style.textContent)
          .join('\n');
        document.head.append(styleElement);
        scriptsRef.current = [...legacyDocument.body.querySelectorAll('script')];
        setMarkup(legacyDocument.body.innerHTML);
      } catch (error) {
        if (error.name !== 'AbortError') setLoadError(error.message);
      }
    }

    loadLegacyPage();
    return () => {
      controller.abort();
      styleElement?.remove();
    };
  }, []);

  useEffect(() => {
    if (!markup) return undefined;
    let active = true;

    async function runLegacyScripts() {
      try {
        for (const script of scriptsRef.current) {
          await appendScript(script);
        }
        if (active) setLoaded(true);
      } catch (error) {
        if (active) setLoadError(error.message);
      }
    }

    runLegacyScripts();
    return () => {
      active = false;
    };
  }, [markup]);

  useEffect(() => {
    if (!loaded || shouldRedirectLinks) return;
    let targetId = sectionId;
    if (!targetId) {
      try {
        targetId = decodeURIComponent(location.hash.slice(1));
      } catch {
        targetId = '';
      }
    }
    if (targetId && targetId !== 'account') document.getElementById(targetId)?.scrollIntoView();
  }, [loaded, location.hash, sectionId, shouldRedirectLinks]);

  if (shouldRedirectLinks) return <Navigate to="/#nijiloot-reports" replace />;

  return (
    <>
      {loadError && (
        <p className="legacy-error" role="alert">
          The website could not be loaded: {loadError}
        </p>
      )}
      {!loaded && !loadError && <p className="legacy-loading" role="status">Loading website…</p>}
      <div dangerouslySetInnerHTML={{ __html: markup }} />
      <Outlet />
    </>
  );
}

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './lib/sentry.js'
import App from './App.jsx'
import { answerStorageFormat } from './lib/storageFormat.js'

// Before anything else can fail: a page that does not answer the service worker is reloaded.
if ('serviceWorker' in navigator) answerStorageFormat(navigator.serviceWorker);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)


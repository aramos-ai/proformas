import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { FirebaseGate } from './components/FirebaseGate.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration skipped if unsupported
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <FirebaseGate>
      {(authContext) => <App authContext={authContext} />}
    </FirebaseGate>
  </ErrorBoundary>
);

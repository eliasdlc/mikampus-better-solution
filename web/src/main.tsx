import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Las fuentes (Archivo y Martian Mono) son variables y viven en
// web/public/fonts; el @font-face está en index.css. Un archivo cubre todos los
// pesos, incluido el 700 de la hoja que se lleva a la oficina.
import './index.css';

import { App, loadFirstPage } from './App.tsx';
import { SSEProvider } from './lib/sse.tsx';
import { applyTheme, resolveTheme } from './lib/theme.ts';
import { AuthProvider } from './lib/auth.tsx';
import { reloadOnMissingChunk } from './lib/lazyPage.ts';

// Aplicar el tema antes del primer render evita el flash de tema claro.
applyTheme(resolveTheme());
reloadOnMissingChunk();

// El service worker (shell offline, requisito para instalar la PWA) solo existe
// en contexto seguro: localhost lo es, http://192.168.x.x NO. Abierta desde el
// teléfono por la LAN, mikampus es una web normal — funciona igual, pero el
// navegador no va a ofrecer instalarla. Registrar sin este guard es un error en
// consola en cada carga desde el teléfono.
if ('serviceWorker' in navigator && window.isSecureContext && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('[pwa] no se pudo registrar el service worker:', err.message);
    });
  });
}

// stale-while-revalidate en toda la app (principio #2): se muestra lo cacheado
// al instante y se refresca en background. Navegar entre pantallas no bloquea.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } },
});

await loadFirstPage(window.location.pathname);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <SSEProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </SSEProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>
);

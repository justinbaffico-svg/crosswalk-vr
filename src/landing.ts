interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// Register lightweight service worker so mobile browsers support full Add-to-Home-Screen PWA mode
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Platform tabs (auto-detect Android vs iOS)
const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.tab-btn'));
const panelIos = document.getElementById('panel-ios');
const panelAndroid = document.getElementById('panel-android');

function selectPlatform(platform: 'ios' | 'android') {
  for (const btn of tabs) {
    const active = btn.dataset.platform === platform;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  if (panelIos) panelIos.hidden = platform !== 'ios';
  if (panelAndroid) panelAndroid.hidden = platform !== 'android';
}

for (const btn of tabs) {
  btn.addEventListener('click', () => {
    selectPlatform(btn.dataset.platform === 'android' ? 'android' : 'ios');
  });
}

if (/android/i.test(navigator.userAgent)) {
  selectPlatform('android');
}

// Native install prompt button when supported (Android Chrome / Desktop Chromium)
let deferredPrompt: BeforeInstallPromptEvent | null = null;
const installBtn = document.getElementById('pwa-install-btn') as HTMLButtonElement | null;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredPrompt = event as BeforeInstallPromptEvent;
  if (installBtn) installBtn.hidden = false;
});

installBtn?.addEventListener('click', async () => {
  if (!deferredPrompt) return;
  await deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  installBtn.hidden = true;
});

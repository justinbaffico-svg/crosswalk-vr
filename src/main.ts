import './style.css';
import { GameController } from './game/GameController';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

const canvasHost = document.getElementById('canvas-host');
const hudRoot = document.getElementById('hud-root');

if (!canvasHost || !hudRoot) {
  throw new Error('Missing #canvas-host or #hud-root in game/index.html');
}

const game = new GameController(canvasHost, hudRoot);
void game.start();

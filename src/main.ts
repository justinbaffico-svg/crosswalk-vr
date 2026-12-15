import './style.css';
import { GameController } from './game/GameController';

const canvasHost = document.getElementById('canvas-host');
const hudRoot = document.getElementById('hud-root');

if (!canvasHost || !hudRoot) {
  throw new Error('Missing #canvas-host or #hud-root in index.html');
}

const game = new GameController(canvasHost, hudRoot);
void game.start();

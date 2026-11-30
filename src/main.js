// Placeholder entry point: checks the backend is reachable. Phase 3 replaces this with the game.
import './styles.css';

const status = document.getElementById('status');
const proto = location.protocol === 'https:' ? 'wss' : 'ws';
const ws = new WebSocket(`${proto}://${location.host}/api/session/TEST22/ws`);
ws.onopen = () => ws.send('hello');
ws.onmessage = (e) => (status.textContent = `Backend OK: ${e.data}`);
ws.onerror = () => (status.textContent = 'Backend not reachable');

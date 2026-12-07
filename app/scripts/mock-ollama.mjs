#!/usr/bin/env node
/**
 * Faux serveur Ollama — sert uniquement à tester l'interface sans modèle réel.
 *   node scripts/mock-ollama.mjs        (écoute sur 127.0.0.1:11436)
 *   OLLAMA_URL=http://127.0.0.1:11436 npm run dev
 *
 * Il imite /api/version, /api/tags et /api/chat (streaming NDJSON) d'Ollama.
 */
import http from 'node:http';

const PORT = Number(process.env.MOCK_PORT || 11436);
const HOST = process.env.MOCK_HOST || '127.0.0.1';
const MODELS = [
  { name: 'qwen2.5:7b', size: 4_683_087_328, details: { family: 'qwen2', parameter_size: '7.6B', quantization_level: 'Q4_K_M' } },
  { name: 'llama3.2:3b', size: 2_019_393_189, details: { family: 'llama', parameter_size: '3.2B', quantization_level: 'Q4_K_M' } },
  { name: 'nomic-embed-text:latest', size: 274_301_824, details: { family: 'nomic-bert', parameter_size: '137M', quantization_level: 'F16' } },
];

const reply = (prompt) =>
  `(réponse simulée — aucun modèle réel n'est chargé)\n\nJ'ai bien reçu : « ${prompt.slice(0, 120)} ».\n\n` +
  `Dans une vraie installation, cette phrase serait générée par Ollama sur ta machine, ` +
  `sans aucune connexion sortante. Le flux ci-dessus arrive mot à mot via /api/chat.`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/version') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ version: '0.0.0-mock' }));
  }
  if (url.pathname === '/api/tags') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ models: MODELS.map((m) => ({ ...m, modified_at: new Date().toISOString(), digest: 'a'.repeat(64) })) }));
  }
  if (url.pathname === '/api/chat' && req.method === 'POST') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      const last = [...(body.messages || [])].reverse().find((m) => m.role === 'user');
      const out = reply(last?.content ?? '');
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const words = out.split(/(\s+)/);
      let i = 0;
      const tick = () => {
        if (i >= words.length) {
          res.write(JSON.stringify({ model: body.model, done: true, eval_count: 128, prompt_eval_count: 96, total_duration: 2_400_000_000 }) + '\n');
          return res.end();
        }
        res.write(JSON.stringify({ model: body.model, message: { role: 'assistant', content: words[i++] }, done: false }) + '\n');
        setTimeout(tick, 18);
      };
      tick();
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

server.listen(PORT, HOST, () => console.log(`Faux Ollama sur http://${HOST}:${PORT}`));

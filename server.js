// server.js
// Proxy local com failover automático de chaves de API da OpenRouter
// Roda em http://localhost:3000 e expõe /v1/chat/completions

const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json({ limit: '20mb' }));

const PORT = process.env.PORT || 3000;
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const KEYS_FILE = path.join(__dirname, 'chaves.txt');

// ---------------------------------------------------------------------------
// 1. Carregamento das chaves
// ---------------------------------------------------------------------------
// Ordem de prioridade:
//   1) arquivo chaves.txt (uma chave por linha)
//   2) variável de ambiente OPENROUTER_KEYS (separadas por vírgula)
//   3) array hardcoded abaixo (fallback de exemplo)

function carregarChaves() {
  // 1) chaves.txt
  if (fs.existsSync(KEYS_FILE)) {
    const linhas = fs
      .readFileSync(KEYS_FILE, 'utf-8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    if (linhas.length > 0) {
      console.log(`[keys] ${linhas.length} chave(s) carregada(s) de chaves.txt`);
      return linhas;
    }
  }

  // 2) variável de ambiente
  if (process.env.OPENROUTER_KEYS) {
    const arr = process.env.OPENROUTER_KEYS.split(',').map((k) => k.trim()).filter(Boolean);
    if (arr.length > 0) {
      console.log(`[keys] ${arr.length} chave(s) carregada(s) de OPENROUTER_KEYS`);
      return arr;
    }
  }

  // 3) fallback hardcoded (SUBSTITUA pelos seus valores reais se quiser usar assim)
  const fallback = ['sk-or-v1-SUA-CHAVE-1', 'sk-or-v1-SUA-CHAVE-2', 'sk-or-v1-SUA-CHAVE-3'];
  console.warn('[keys] Nenhum chaves.txt ou OPENROUTER_KEYS encontrado. Usando array fallback.');
  return fallback;
}

const API_KEYS = carregarChaves();

if (API_KEYS.length === 0) {
  console.error('Nenhuma chave de API disponível. Encerrando.');
  process.exit(1);
}

// Índice "grudento" (sticky): guarda qual foi a última chave que funcionou,
// para não ficar testando chaves mortas em toda requisição nova.
let currentKeyIndex = 0;

// ---------------------------------------------------------------------------
// 2. Detecção de erro de cota / limite de taxa
// ---------------------------------------------------------------------------
function isQuotaOuRateLimitError(error) {
  if (!error.response) return false; // erro de rede, não é problema de chave

  const status = error.response.status;
  if (status === 429 || status === 402) return true;

  // Alguns provedores devolvem 400/403 com mensagem de quota/limite no corpo
  const data = error.response.data;
  const msg = JSON.stringify(data || {}).toLowerCase();
  if (
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('insufficient_quota') ||
    msg.includes('credits') ||
    msg.includes('limit exceeded')
  ) {
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// 3. Rota principal: /v1/chat/completions
// ---------------------------------------------------------------------------
app.post('/v1/chat/completions', async (req, res) => {
  const totalChaves = API_KEYS.length;
  let ultimoErro = null;

  for (let tentativa = 0; tentativa < totalChaves; tentativa++) {
    const indice = (currentKeyIndex + tentativa) % totalChaves;
    const chave = API_KEYS[indice];
    const chaveMascarada = chave.slice(0, 10) + '...' + chave.slice(-4);

    try {
      console.log(`[proxy] Tentando chave #${indice + 1} (${chaveMascarada})`);

      const response = await axios.post(OPENROUTER_URL, req.body, {
        headers: {
          Authorization: `Bearer ${chave}`,
          'Content-Type': 'application/json',
          // Cabeçalhos opcionais recomendados pela OpenRouter (podem ser customizados)
          'HTTP-Referer': process.env.OPENROUTER_REFERRER || 'http://localhost',
          'X-Title': process.env.OPENROUTER_TITLE || 'Local Failover Proxy',
        },
        // Necessário se o cliente pedir streaming (stream: true no body).
        // Sem tratamento de stream nesse proxy, então respondemos sempre como JSON completo.
        timeout: 120000,
        validateStatus: () => true, // deixamos nós mesmos decidir o que é erro
      });

      if (response.status >= 200 && response.status < 300) {
        // Sucesso: essa chave passa a ser a "preferida" nas próximas requisições
        currentKeyIndex = indice;
        console.log(`[proxy] Sucesso com a chave #${indice + 1}`);
        return res.status(response.status).json(response.data);
      }

      // Status de erro: decide se é falha de cota (troca de chave) ou erro real
      const erroSimulado = { response: { status: response.status, data: response.data } };
      if (isQuotaOuRateLimitError(erroSimulado)) {
        console.warn(`[proxy] Chave #${indice + 1} sem cota/limite atingido (status ${response.status}). Tentando próxima...`);
        ultimoErro = erroSimulado;
        continue; // tenta a próxima chave
      }

      // Erro que não é de cota (ex: 400 de payload inválido) -> repassa direto ao cliente
      console.error(`[proxy] Erro não relacionado à chave (status ${response.status}). Repassando ao cliente.`);
      return res.status(response.status).json(response.data);
    } catch (error) {
      // Erro de rede/timeout ou exceção do axios
      if (isQuotaOuRateLimitError(error)) {
        console.warn(`[proxy] Chave #${indice + 1} falhou por cota/limite. Tentando próxima...`);
        ultimoErro = error;
        continue;
      }

      console.error(`[proxy] Erro inesperado com a chave #${indice + 1}:`, error.message);
      ultimoErro = error;
      continue; // por segurança, tenta a próxima chave mesmo assim
    }
  }

  // Se chegou aqui, todas as chaves falharam
  console.error('[proxy] Todas as chaves falharam.');
  const status = ultimoErro?.response?.status || 500;
  const data = ultimoErro?.response?.data || { error: 'Todas as chaves de API falharam ou estão sem cota.' };
  return res.status(status).json(data);
});

// ---------------------------------------------------------------------------
// 4. (Opcional) Passthrough genérico para outras rotas /v1/* sem failover
//    Útil para /v1/models e outros endpoints que o cliente possa chamar.
// ---------------------------------------------------------------------------
app.all('/v1/*', async (req, res) => {
  const chave = API_KEYS[currentKeyIndex];
  try {
    const url = `https://openrouter.ai${req.originalUrl}`;
    const response = await axios({
      method: req.method,
      url,
      data: req.body,
      headers: {
        Authorization: `Bearer ${chave}`,
        'Content-Type': 'application/json',
      },
      validateStatus: () => true,
    });
    res.status(response.status).json(response.data);
  } catch (error) {
    res.status(500).json({ error: 'Erro no passthrough genérico', detalhe: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`\nProxy OpenRouter com failover rodando em http://localhost:${PORT}`);
  console.log(`Endpoint principal: http://localhost:${PORT}/v1/chat/completions`);
  console.log(`Total de chaves carregadas: ${API_KEYS.length}\n`);
});

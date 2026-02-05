import express from 'express';
import pkg from 'pg';
const { Pool } = pkg;
import cors from 'cors';
import wppPkg from 'whatsapp-web.js';
const { Client, LocalAuth } = wppPkg;
import qrcode from 'qrcode';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';

import usuariosRoutes from './src/hooks/usuariosRoutes.js';
import loginRoutes from './src/hooks/loginRoutes.js';


const app = express();
app.use(express.json());
app.use(cors());

// Rotas de usuários
app.use('/api', usuariosRoutes);

// Rotas de login
app.use('/api', loginRoutes);

const server = createServer(app);
const wss = new WebSocketServer({ server });

// Endpoint para cadastrar novo lead
app.post('/api/leads/cadastrar', async (req, res) => {
  const { nome, telefone, cnpj, datahora, id_whatsapp } = req.body;
  if (!nome || !telefone) return res.status(400).json({ error: 'nome e telefone obrigatórios' });
  try {
    const result = await pool.query(
      'INSERT INTO leads_whatsapp (nome, telefone, cnpj, datahora, id_whatsapp) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [nome, telefone, cnpj || null, datahora || null, id_whatsapp || null]
    );
    res.json({ success: true, lead: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao cadastrar lead', details: err.message });
  }
});

// Configure sua conexão PostgreSQL
const pool = new Pool({
  user: 'postgres', 
  host: 'localhost',
  database: 'postgres', 
  password: '123456', 
  port: 5432,
});

// Função para buscar leads do banco de dados
async function getLeadsFromDB() {
  const { rows } = await pool.query('SELECT * FROM leads_whatsapp ORDER BY id');
  return rows;
}

// Instância global do WhatsApp Client
const wppClient = new Client({
  authStrategy: new LocalAuth(),
  puppeteer: { headless: true }
});

let qrCodeData = null;
let wppReady = false;

wppClient.on('qr', (qr) => {
  qrCodeData = qr;
  wppReady = false;
  console.log('QR code gerado para conexão WhatsApp');
});

wppClient.on('ready', () => {
  wppReady = true;
  console.log('WhatsApp conectado!');
});

wppClient.on('disconnected', () => {
  wppReady = false;
  qrCodeData = null;
  console.log('WhatsApp desconectado!');
});

wppClient.initialize();

// Armazenar mensagens por número com cache e timestamp
const chatHistory = {};
const chatCache = {}; // { numero: { messages: [...], timestamp: Date.now() } }
const CACHE_EXPIRATION_TIME = 5 * 60 * 1000; // 5 minutos
const wsConnections = new Set(); // Armazenar conexões WebSocket ativas

// Mapeamento dinâmico: whatsappIdConversa → numeroLead normalizado
// Quando o frontend abre a modal, registra qual número está usando
const conversationMap = {}; // { "81935208579108": "5545999306874", ... }
const conversationTimeout = {}; // Para limpar mappings antigos

wppClient.on('message', (msg) => {
  console.log('\n🟣 ===== MESSAGE EVENT =====');
  console.log('msg.from:', msg.from);
  
  // Tentar obter o contato para pegar o número real
  msg.getContact().then(contact => {
    let numero = contact.number || msg.from;
    numero = numero.split('@')[0];
    
    let numeroLimpo = numero.replace(/\D/g, '');
    if (!numeroLimpo.startsWith('55') && numeroLimpo.length <= 13) {
      numeroLimpo = '55' + numeroLimpo;
    }
    
    console.log('✅ Número do contato:', numeroLimpo);
    
    if (!chatHistory[numeroLimpo]) chatHistory[numeroLimpo] = [];
    // Detecta mídia
    if (msg.hasMedia) {
      msg.downloadMedia().then(media => {
        const mediaMsg = {
          fromMe: msg.fromMe,
          type: media.mimetype.startsWith('image') ? 'image' : media.mimetype.startsWith('audio') ? 'audio' : 'file',
          mimetype: media.mimetype,
          body: msg.body,
          mediaData: media.data, // base64
          timestamp: msg.timestamp
        };
        chatHistory[numeroLimpo].push(mediaMsg);
        delete chatCache[numeroLimpo];
        broadcastNewMessage(numeroLimpo, mediaMsg);
      });
    } else {
      const textMsg = {
        fromMe: msg.fromMe,
        body: msg.body,
        timestamp: msg.timestamp
      };
      chatHistory[numeroLimpo].push(textMsg);
      delete chatCache[numeroLimpo];
      broadcastNewMessage(numeroLimpo, textMsg);
    }
    console.log('🔊 Broadcasting para:', numeroLimpo);
    console.log('🟣 ===== END MESSAGE =====\n');
  }).catch(err => {
    console.error('❌ Erro em getContact:', err);
    // Fallback
    let numero = (msg.fromMe ? msg.to : msg.from) || '';
    numero = numero.split('@')[0].replace(/\D/g, '');
    if (!numero.startsWith('55') && numero.length <= 13) numero = '55' + numero;
    
    if (!chatHistory[numero]) chatHistory[numero] = [];
    chatHistory[numero].push({
      fromMe: msg.fromMe,
      body: msg.body,
      timestamp: msg.timestamp
    });
    delete chatCache[numero];
    
    const messageData = {
      fromMe: msg.fromMe,
      body: msg.body,
      timestamp: msg.timestamp
    };
    console.log('🔊 Broadcasting para:', numero);
    broadcastNewMessage(numero, messageData);
  }).catch(err => {
    console.error('❌ Erro ao processar message:', err);
    let numero = (msg.fromMe ? msg.to : msg.from) || '';
    numero = numero.split('@')[0].replace(/\D/g, '');
    if (!numero.startsWith('55') && numero.length <= 13) numero = '55' + numero;
    
    if (!chatHistory[numero]) chatHistory[numero] = [];
    chatHistory[numero].push({
      fromMe: msg.fromMe,
      body: msg.body,
      timestamp: msg.timestamp
    });
    delete chatCache[numero];
    broadcastNewMessage(numero, {
      fromMe: msg.fromMe,
      body: msg.body,
      timestamp: msg.timestamp
    });
  });
});

wppClient.on('message_create', (msg) => {
  console.log('\n🔵 ===== MESSAGE_CREATE EVENT =====');
  
  // Tentar obter o contato para pegar o número real
  msg.getContact().then(contact => {
    let numero = contact.number || msg.to;
    numero = numero.split('@')[0];
    
    let numeroLimpo = numero.replace(/\D/g, '');
    if (!numeroLimpo.startsWith('55') && numeroLimpo.length <= 13) {
      numeroLimpo = '55' + numeroLimpo;
    }
    
    console.log('✅ Número do contato (msg_create):', numeroLimpo);
    
    if (!chatHistory[numeroLimpo]) chatHistory[numeroLimpo] = [];
    chatHistory[numeroLimpo].push({
      fromMe: true,
      body: msg.body,
      timestamp: msg.timestamp
    });
    
    const messageData = {
      fromMe: true,
      body: msg.body,
      timestamp: msg.timestamp
    };
    console.log('🔊 Broadcasting para:', numeroLimpo);
    broadcastNewMessage(numeroLimpo, messageData);
    console.log('🔵 ===== END MESSAGE_CREATE =====\n');
  }).catch(err => {
    console.error('❌ Erro em getContact (msg_create):', err);
    // Fallback
    let numero = msg.to.split('@')[0];
    numero = numero.replace(/\D/g, '');
    if (!numero.startsWith('55') && numero.length <= 13) numero = '55' + numero;
    
    if (!chatHistory[numero]) chatHistory[numero] = [];
    chatHistory[numero].push({
      fromMe: true,
      body: msg.body,
      timestamp: msg.timestamp
    });
    broadcastNewMessage(numero, {
      fromMe: true,
      body: msg.body,
      timestamp: msg.timestamp
    });
  });
});

// Endpoint para obter leads e índice liberado
// Endpoint para obter leads do banco
app.get('/api/leads', async (req, res) => {
  try {
    const leads = await getLeadsFromDB();
    res.json({ leads });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar leads', details: err.message });
  }
});
// Endpoint para atualizar o id_whatsapp de um lead
app.post('/api/leads/update-id-whatsapp', async (req, res) => {
  const { id, id_whatsapp } = req.body;
  if (!id || !id_whatsapp) return res.status(400).json({ error: 'id e id_whatsapp obrigatórios' });
  try {
    await pool.query('UPDATE leads_whatsapp SET id_whatsapp = $1 WHERE id = $2', [id_whatsapp, id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar id_whatsapp', details: err.message });
  }
});

// Endpoint para liberar próximo lead após envio
app.post('/api/leads/next', async (req, res) => {
  const { user_id, next_index } = req.body;
  if (!user_id || typeof next_index !== 'number') {
    return res.status(400).json({ error: 'user_id e next_index obrigatórios' });
  }
  try {
    // Verifica se o lead atual tem sessao_conversa = TRUE
    const leadAtualIndex = next_index - 1;
    const leadAtualRes = await pool.query('SELECT id, sessao_conversa FROM leads_whatsapp ORDER BY id LIMIT 1 OFFSET $1', [leadAtualIndex]);
    if (!leadAtualRes.rows.length || !leadAtualRes.rows[0].sessao_conversa) {
      return res.status(403).json({ error: 'Lead atual ainda não teve conversa iniciada (sessao_conversa = FALSE)' });
    }
    await pool.query(
      `INSERT INTO leads_status (user_id, lead_index, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id) DO UPDATE SET lead_index = $2, updated_at = NOW()`,
      [user_id, next_index]
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar status do lead' });
  }
});

// Endpoint para registrar quando uma conversa é aberta
app.post('/api/whatsapp/conversation/start', (req, res) => {
  const { numero } = req.body;
  if (!numero) return res.status(400).json({ error: 'número obrigatório' });
  
  // Normalizar o número
  const numeroNormalizado = numero.replace(/\D/g, '');
  let numFormatted = numeroNormalizado;
  if (!numFormatted.startsWith('55') && numFormatted.length <= 13) {
    numFormatted = '55' + numFormatted;
  }
  
  console.log('📱 Conversa iniciada com:', numFormatted);
  console.log('💾 Aguardando para mapear com ID de conversa do WhatsApp...');
  
  res.json({ success: true, numero: numFormatted });
});

// Endpoint para limpar mapping quando conversa é fechada
app.post('/api/whatsapp/conversation/end', (req, res) => {
  const { numero } = req.body;
  if (!numero) return res.status(400).json({ error: 'número obrigatório' });
  
  // Remove todos os mappings para este número
  Object.keys(conversationMap).forEach(key => {
    if (conversationMap[key] === numero) {
      delete conversationMap[key];
      if (conversationTimeout[key]) clearTimeout(conversationTimeout[key]);
      console.log('🗑️ Mapping removido:', key, '→', numero);
    }
  });
  
  res.json({ success: true });
});

// Rota para obter o QR code (base64) e status de conexão
app.get('/api/whatsapp/qr', async (req, res) => {
  // wppClient.info é definido quando conectado
  const info = wppClient && wppClient.info ? wppClient.info : null;
  const isReady = wppReady && info && info.wid;
  console.log('DEBUG /api/whatsapp/qr:', {
    info,
    isReady,
    qrCodeData: !!qrCodeData
  });
  if (!qrCodeData && !isReady) {
    return res.status(400).json({ error: 'QR code não disponível', ready: false, info: null });
  }
  let qrImage = null;
  if (qrCodeData) {
    qrImage = await qrcode.toDataURL(qrCodeData);
  }
  res.json({ qr: qrImage, ready: !!isReady, info });
});

// Endpoint para editar status do lead
app.put('/api/leads/:id/status', async (req, res) => {
  const { id } = req.params;
  const { status_lead, obs_perdido } = req.body;
  if (!id || !status_lead) return res.status(400).json({ error: 'id e status_lead obrigatórios' });
  try {
    if (status_lead === 'PERDIDO') {
      await pool.query('UPDATE leads_whatsapp SET status_lead = $1, obs_perdido = $2 WHERE id = $3', [status_lead, obs_perdido || null, id]);
    } else {
      await pool.query('UPDATE leads_whatsapp SET status_lead = $1, obs_perdido = NULL WHERE id = $2', [status_lead, id]);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao atualizar status do lead', details: err.message });
  }
});

// Rota para enviar mensagem para um número
app.post('/api/whatsapp/send', async (req, res) => {
  const { numero, mensagem } = req.body;
  if (!wppReady) return res.status(400).json({ error: 'WhatsApp não conectado' });
  if (!numero || !mensagem) return res.status(400).json({ error: 'Número e mensagem obrigatórios' });
  try {
    // Normalização robusta do número
    let numeroFormatado = numero.replace(/\D/g, ''); // remove tudo que não for dígito
    if (numeroFormatado.length === 12 && numeroFormatado.startsWith('550')) {
      numeroFormatado = '55' + numeroFormatado.slice(3);
    } else if (numeroFormatado.length === 13 && numeroFormatado.startsWith('550')) {
      numeroFormatado = '55' + numeroFormatado.slice(3);
    } else if (numeroFormatado.length === 11 && numeroFormatado.startsWith('0')) {
      numeroFormatado = numeroFormatado.slice(1);
    }
    if (!numeroFormatado.startsWith('55')) {
      numeroFormatado = '55' + numeroFormatado;
    }
    console.log('Enviando para:', numeroFormatado);

    // Verifica se o número existe no WhatsApp
    const numberId = await wppClient.getNumberId(numeroFormatado);
    console.log('NumberId retornado:', numberId);

    if (!numberId) {
      return res.status(404).json({ error: 'Número não encontrado no WhatsApp ou não tem chat ativo' });
    }

    await wppClient.sendMessage(numberId._serialized, mensagem);

    // Atualiza a coluna sessao_conversa para TRUE no lead correspondente
    await pool.query('UPDATE leads_whatsapp SET sessao_conversa = TRUE WHERE telefone = $1', [numero]);

    res.json({ success: true });
  } catch (err) {
    console.error('Erro ao enviar mensagem:', err);
    res.status(500).json({ error: 'Erro ao enviar mensagem', details: err.message || err });
  }
});

// Rota para buscar histórico de conversa
app.get('/api/whatsapp/chat/:numero', async (req, res) => {
  try {
    let numeroFormatado = req.params.numero.replace(/\D/g, '');
    if (!numeroFormatado.startsWith('55')) {
      numeroFormatado = '55' + numeroFormatado;
    }
    console.log('Buscando histórico para:', numeroFormatado);
    
    // Verificar se está em cache e ainda é válido
    if (chatCache[numeroFormatado] && (Date.now() - chatCache[numeroFormatado].timestamp) < CACHE_EXPIRATION_TIME) {
      console.log('Retornando histórico do cache');
      return res.json({ history: chatCache[numeroFormatado].messages });
    }
    
    console.log('Cache expirado ou não existe, buscando do WhatsApp...');
    
    // Verifica se o número existe no WhatsApp e pega o ID correto
    const numberId = await wppClient.getNumberId(numeroFormatado);
    if (!numberId) {
      console.log('Número não encontrado, retornando histórico vazio');
      return res.json({ history: [] });
    }
    
    console.log('NumberId encontrado:', numberId._serialized);
    
    // 🔑 IMPORTANTE: Mapear este ID para o número normalizado
    if (numberId._serialized) {
      const chatId = numberId._serialized.split('@')[0];
      conversationMap[chatId] = numeroFormatado;
      console.log('✅ Mapeamento registrado:', chatId, '→', numeroFormatado);
      
      // Limpar timeout antigo se existir
      if (conversationTimeout[chatId]) clearTimeout(conversationTimeout[chatId]);
      
      // Definir timeout para remover o mapeamento após 1 hora de inatividade
      conversationTimeout[chatId] = setTimeout(() => {
        delete conversationMap[chatId];
        console.log('🗑️ Mapeamento expirado:', chatId);
      }, 60 * 60 * 1000); // 1 hora
    }
    
    // Busca o chat do WhatsApp usando o ID correto
    const chat = await wppClient.getChatById(numberId._serialized);
    if (!chat) {
      return res.json({ history: [] });
    }
    
    // Busca as mensagens do chat
    const messages = await chat.fetchMessages({ limit: 50 });
    const history = await Promise.all(messages.map(async msg => {
      if (msg.hasMedia) {
        const media = await msg.downloadMedia();
        return {
          fromMe: msg.fromMe,
          type: media.mimetype.startsWith('image') ? 'image' : media.mimetype.startsWith('audio') ? 'audio' : 'file',
          mimetype: media.mimetype,
          body: msg.body,
          mediaData: media.data, // base64
          timestamp: msg.timestamp
        };
      } else {
        return {
          fromMe: msg.fromMe,
          body: msg.body,
          timestamp: msg.timestamp
        };
      }
    }));

    // Extrai o id_whatsapp do chatId
    const id_whatsapp = numberId._serialized.split('@')[0];

    // Armazenar no cache com timestamp
    chatCache[numeroFormatado] = {
      messages: history,
      timestamp: Date.now()
    };

    console.log(`Histórico encontrado: ${history.length} mensagens (armazenado em cache)`);
    res.json({ history, id_whatsapp });
  } catch (err) {
    console.error('Erro ao buscar histórico:', err);
    res.json({ history: [] });
  }
});

// Endpoint para exportar relatório de leads em CSV
app.get('/api/leads/relatorio/csv', async (req, res) => {
  const { dataInicio, dataFim } = req.query;
  if (!dataInicio || !dataFim) {
    return res.status(400).json({ error: 'dataInicio e dataFim obrigatórios' });
  }
  try {
    const result = await pool.query(
      `SELECT cnpj, nome, telefone, datahora FROM leads_whatsapp WHERE datahora >= $1 AND datahora <= $2 ORDER BY datahora ASC`,
      [dataInicio, dataFim]
    );
    const leads = result.rows;
    let csv = 'CNPJ,Nome,Telefone,Data/Hora\n';
    csv += leads.map(lead => [
      lead.cnpj,
      lead.nome,
      lead.telefone,
      lead.datahora ? new Date(lead.datahora).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
    ].map(v => `"${(v||'').toString().replace(/"/g,'""')}"`).join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="relatorio-leads-${dataInicio}-a-${dataFim}.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao exportar CSV', details: err.message });
  }
});
// Endpoint para retornar volume de leads agrupado por período (day|week|month)
app.get('/api/leads/volume', async (req, res) => {
  const { period = 'day', start, end } = req.query;
  if (!start || !end) return res.status(400).json({ error: 'start e end obrigatórios' });
  const valid = { day: 'day', week: 'week', month: 'month' };
  const p = valid[period] || 'day';
  try {
    const q = `SELECT date_trunc('${p}', datahora) AS periodo, COUNT(*)::int AS count FROM leads_whatsapp WHERE datahora >= $1 AND datahora <= $2 GROUP BY periodo ORDER BY periodo ASC`;
    const { rows } = await pool.query(q, [start, end]);
    const mapped = rows.map(r => ({ label: r.periodo.toISOString(), count: r.count }));
    res.json({ data: mapped });
  } catch (err) {
    console.error('Erro em /api/leads/volume', err);
    res.status(500).json({ error: 'Erro ao buscar volume', details: err.message });
  }
});

// Endpoint para relatório de leads por data
app.get('/api/leads/relatorio', async (req, res) => {
  const { dataInicio, dataFim } = req.query;
  if (!dataInicio || !dataFim) {
    return res.status(400).json({ error: 'dataInicio e dataFim obrigatórios' });
  }
  try {
    // Considera datahora como timestamp ou string ISO
    const result = await pool.query(
      `SELECT * FROM leads_whatsapp WHERE datahora >= $1 AND datahora <= $2 ORDER BY datahora ASC`,
      [dataInicio, dataFim]
    );
    res.json({ leads: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar relatório', details: err.message });
  }
});

// Inicialização do servidor
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Servidor backend rodando na porta ${PORT}`);
});

// WebSocket para notificações em tempo real
wss.on('connection', (ws) => {
  console.log('Cliente WebSocket conectado');
  wsConnections.add(ws);
  
  ws.on('close', () => {
    console.log('Cliente WebSocket desconectado');
    wsConnections.delete(ws);
  });
});

// Função para broadcast de novas mensagens
function broadcastNewMessage(numero, message) {
  const payload = JSON.stringify({
    type: 'new_message',
    numero: numero,
    message: message
  });
  
  console.log('Enviando para', wsConnections.size, 'clientes WebSocket:', payload);
  
  wsConnections.forEach((ws) => {
    if (ws.readyState === 1) { // 1 = OPEN
      ws.send(payload);
    }
  });
}

// --- Fim do backend ---


import express from 'express';
import bcrypt from 'bcrypt';
import pool from './db.js';
import { autenticarJWT } from './authMiddleware.js';
const router = express.Router();

// Criar usuário (protegido)
router.post('/usuarios', autenticarJWT, async (req, res) => {
  const { nome, senha, status, tipo_usuario, telas_liberadas } = req.body;
  try {
    const senha_hash = await bcrypt.hash(senha, 10);
    const result = await pool.query(
      `INSERT INTO usuarios (nome, senha_hash, status, tipo_usuario, telas_liberadas)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [nome, senha_hash, status, tipo_usuario, telas_liberadas]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Editar usuário (protegido)
router.put('/usuarios/:id', autenticarJWT, async (req, res) => {
  const { id } = req.params;
  const { nome, status, tipo_usuario, telas_liberadas } = req.body;
  try {
    const result = await pool.query(
      `UPDATE usuarios SET nome=$1, status=$2, tipo_usuario=$3, telas_liberadas=$4 WHERE id=$5 RETURNING *`,
      [nome, status, tipo_usuario, telas_liberadas, id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Deletar usuário (protegido)
router.delete('/usuarios/:id', autenticarJWT, async (req, res) => {
  const { id } = req.params;
  try {
    await pool.query('DELETE FROM usuarios WHERE id=$1', [id]);
    res.json({ message: 'Usuário deletado com sucesso' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Listar usuários
router.get('/usuarios', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM usuarios');
    res.json(result.rows);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;

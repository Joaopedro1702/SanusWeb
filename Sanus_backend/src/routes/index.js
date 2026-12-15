const express = require("express");
const multer = require("multer");
const router = express.Router();
const bcrypt = require("bcryptjs");
const jwt = require('jsonwebtoken');
const { jwtSecret, mpPublicKey, publicBaseUrl } = require('../config');
const criarCtl = require("../controllers/criarController.js");
const consultar = require("../controllers/consultarController.js");
const atualizarCtl = require ("../controllers/atualizarController.js");
const apagar = require("../controllers/apagarController.js");
const dashboardController = require("../controllers/dashboardController.js") 
const usuarioRepo = require("../repositories/usuarioRepository.js");
const { autenticar } = require("../middleware/auth.js");
const usuario = require("../repositories/usuarioRepository");
const validarCpf = require("../middleware/validaCpf.js");
const validarTelefone = require("../middleware/validaTelefone.js");
const db = require("../connection/db.js");
const vendaUsuario = require("../repositories/vendaRepository");
const produtos = require("../repositories/produtoRepository.js");
const vendaRepository = require("../repositories/vendaRepository.js");
const pagamento = require("../repositories/pagamentoVendaRepository.js");
const clienteRepository = require("../repositories/clienteRepository.js");
const funcionarioRepo = require("../repositories/funcionarioRepository.js");
const {
  criarClientesMercadoPago,
  WebhookSignatureValidator,
} = require("../services/mercadoPago.js");
//login

router.post("/login", async (req, res) => {
    try{
        const {email, senha} = req.body;
        const usuario = await usuarioRepo.buscarUsuarioPorEmail({email});
        const ok = usuario && await bcrypt.compare(senha, usuario.senha);
        if (!ok) return res.status(401).json({error: "Credenciais inválidas!"});
        
        const token = jwt.sign({id: usuario.id}, jwtSecret, {expiresIn: "8h"});
        res.json({token, id:usuario.id, nome: usuario.nome})
    }catch(err){
        console.error(err);
        res.status(500).json({error: err.message});
    }
});


// O cadastro feito pelo site precisa criar também o registro de cliente,
// pois apenas clientes podem finalizar compras online.
router.post("/usuarios", validarCpf, validarTelefone, (req, res, next) => {
  const erroIdade = validarIdade(req.body?.data_Nasc);

  if (erroIdade){
    return res.status(400).json({error: erroIdade});
  }

  req.body.aceitaOfertas = Boolean(req.body.aceitaOfertas);
  return criarCtl(cliente.criarCliente)(req, res, next);
});

//Função auziliar para rotas de pagamentos

async function consultarMetodoPagamento(paymentMethodId) {
  const resposta = await fetch("https://api.mercadopago.com/v1/payment_methods",
    {
      headers: {
        Authorization: 
        `Bearer ${process.env.MP_TOKEN_ACCESS}`
      }
    }
  );
  if (!resposta.ok){
    throw new Error("Erro ao consultar meios de pagamentos");
  }
  const metodos = await resposta.json();

  return metodos.find(
    metodo => metodo.id === paymentMethodId
    );
  }

/*
*PAGAMENTOS
*Rotas pra pagamentos
*/
router.get("/pagamentos/config", (req, res) => {
  if (!mpPublicKey) {
    return res.status(503).json({ error: "Chave pública do Mercado Pago não configurada." });
  }
  return res.json({ publicKey: mpPublicKey });
});

async function atualizarStatusConfirmado(venda, pagamento) {
  const referencia = pagamento.external_reference;
  if (pagamento.currency_id !== "BRL" ||
      Math.round(Number(pagamento.transaction_amount) * 100) !== Math.round(Number(venda.valor) * 100)) {
    console.error("Pagamento Mercado Pago diverge da venda", referencia);
    return;
  }
  const estadosPermitidos = new Set([
    "approved", "pending", "in_process", "rejected", "cancelled", "refunded", "charged_back",
  ]);
  const status = estadosPermitidos.has(pagamento.status) ? pagamento.status : "pending";
  await db.query(
    `UPDATE Tbl_Venda
     SET status_pagamento = ?, mp_payment_id = ?
     WHERE referencia = ? AND (mp_payment_id IS NULL OR mp_payment_id = ?)
       AND (status_pagamento IN ('pending', 'in_process') OR ? IN ('refunded', 'charged_back'))`,
    [status, String(pagamento.id), referencia, String(pagamento.id), status],
  );
}

router.post("/pagamentos/webhook", async (req,res) => {
  try{
    const paymentId = String(req.query["data.id"] || req.body?.data?.id || "");
    const secret = process.env.MP_WEBHOOK_SECRET;

    if (!paymentId || !secret){
      return res.sendStatus(secret ? 400 : 503);
    }
    try {
      WebhookSignatureValidator.validate({
        xSignature: req.headers["x-signature"],
        xRequestId: req.headers["x-request-id"],
        dataId: paymentId,
        secret,
        toleranceSeconds: 300,
      });
    } catch (error) {
      console.warn("Assinatura de webhook Mercado Pago inválida:", error.message);
      return res.sendStatus(401);
    }
      // Consulte o pagamento na API; não confie no status informado pelo navegador.
      const { payment } = criarClientesMercadoPago();
      const pagamento = await payment.get({ id: paymentId });
      const referencia = pagamento.external_reference;
      if (!referencia) return res.sendStatus(200);

      const [vendas] = await db.query(
        "SELECT id, valor, mp_payment_id FROM Tbl_Venda WHERE referencia = ? LIMIT 1",
        [referencia],
      );
      if (tipo === "cartao"){
        if (!cartao?.token || !cartao.payment_method_id || !Number.isInteger(cartao.installments)||
        cartao.installments < 1){
          return res.status(400).json({
            erro: "Dados do cartão inválidos."
          });
        }
        if (cartao.modalidade === "debito" && 
          cartao.installments !== 1){
            return res.status(400).json({
              erro: "O débito só permite pagamento à vista."
            });
          }
      }
      const venda = vendas[0];
      // Eventos de pagamentos que não pertencem a uma venda Sanus são ignorados.
      if (!venda) return res.sendStatus(200);

      await atualizarStatusConfirmado(venda, pagamento);
      return res.sendStatus(200);
  }catch(error){
    console.error("Erro ao processar webhook Mercado Pago:", error.message);
    return res.sendStatus(error.status || 500);
  }
});

//Rota especifica para pagamentos

router.post("/pagamentos", autenticar,async (req,res) => {
  try{
    //O site envia o ID da reserva e os dados da forma de pagamento
    const { pedidoId, tipo, cartao } = req.body || {};
    if (!Number.isSafeInteger(pedidoId) || pedidoId <= 0 || !["pix", "cartao"].includes(tipo)) {
      return res.status(400).json({ erro: "Pedido ou forma de pagamento inválida." });
    }

    if (tipo === "cartao") {

      if (!cartao?.token || !cartao.payment_method_id) {
          return res.status(400).json({
              erro: "Dados do cartão inválidos."
          });
      }

      if (!["credito", "debito"].includes(cartao.modalidade)) {
          return res.status(400).json({
              erro: "Modalidade de cartão inválida."
          });
      }

      if (
          !Number.isInteger(cartao.installments) ||
          cartao.installments < 1
      ) {
          return res.status(400).json({
              erro: "Quantidade de parcelas inválida."
          });
      }

      if (
          cartao.modalidade === "debito" &&
          cartao.installments !== 1
      ) {
          return res.status(400).json({
              erro: "Pagamento no débito deve ser à vista."
          });
      }

      if (
          cartao.modalidade === "credito" &&
          cartao.installments > 12
      ) {
          return res.status(400).json({
              erro: "O limite é de 12 parcelas."
          });
      }
  }
    const perfil = await usuarioRepo.buscarPerfilUsuario({id: req.usuario.id});

    if (!perfil?.email){
      return res.status(400).json({erro: "E-mail do usuário não encontrado"});
    }
    //Busca a reserva com o ID recebido
    const vendas = await vendaRepository.buscarVendaPorId({id:pedidoId});
    const venda = vendas[0];

    if(!venda){
      return res.status(404).json({erro: "Venda não encontrada"});
    }

    const clientes = await cliente.buscarClientePorUsuarioId({
      id_Usuario: req.usuario.id
    });

    const clienteEncontrado = clientes[0];
    if (!clienteEncontrado || venda.id_Cliente !== clienteEncontrado.id){
      return res.status(403).json({erro: "Esta venda não pertence a você"});
    }
    if (!venda.referencia?.trim()) {
      console.warn("Venda sem referência de pagamento", { pedidoId });
      return res.status(400).json({ erro: "Venda sem referência de pagamento." });
    }
    const canal = venda.canal_Venda ?? venda.canal_venda;
    if (String(canal ?? "").trim().toLowerCase() !== "site") {
      console.warn("Canal inválido para pagamento online", { pedidoId, canal });
      return res.status(400).json({ erro: "O canal da venda não corresponde ao site." });
    }
    const pagamentoMp = await processarCobranca(venda, tipo, cartao, perfil.email);
    const dadosPix = pagamentoMp.point_of_interaction?.transaction_data;
    return res.json({
      referencia: venda.referencia,
      status: pagamentoMp.status,
      qrCode: dadosPix?.qr_code,
      qrCodeBase64: dadosPix?.qr_code_base64
    });
  } catch (erro) {
    console.error("Erro ao processar pagamento:", erro.message);
    return res.status(500).json({ erro: "Não foi possível confirmar o pagamento. Consulte seus pedidos." });
  }
});


//ROTA DE CATALOGO DE PRODUTOS
router.get("/catalogo", async (req, res) => {
  try{
    const lista = await produtos.listarProdutos();

    res.json(lista.map(produto => ({
      id: produto.id,
      nome: produto.nome,
      descricao: produto.descricao,
      preco: produto.preco,
      tarja: produto.tarja,
      foto_perfil: produto.foto_perfil
    })));
  }catch(erro){
    res.status(500).json({
      erro: "Erro ao buscar produtos."
    });
  }
});

// A trava vale apenas para esta venda. Após uma resposta perdida, a mesma
// referência também protege a chamada ao provedor até o ID ser persistido.
async function processarCobranca(venda, tipo, cartao, email) {
  const conexao = await db.getConnection();
  try {
    await conexao.beginTransaction();
    const [[atual]] = await conexao.query(
      "SELECT status_pagamento, mp_payment_id FROM Tbl_Venda WHERE id = ? AND referencia = ? FOR UPDATE",
      [venda.id, venda.referencia]
    );
    if (!atual) throw new Error("Venda não encontrada.");
    if (["approved", "rejected", "cancelled", "refunded", "charged_back"].includes(atual.status_pagamento)) {
      await conexao.commit();
      return { status: atual.status_pagamento };
    }

    const { payment } = criarClientesMercadoPago();
    const pagamentoMp = atual.mp_payment_id
      ? await payment.get({ id: atual.mp_payment_id })
      : await payment.create({
          body: {
            transaction_amount: Number(venda.valor),
            description: `Compra sanus - ${venda.referencia}`,
            payment_method_id: tipo === "cartao" ? cartao.payment_method_id : "pix",
            ...(tipo === "cartao" ? {
              token: cartao.token,
              installments: cartao.installments,
              ...(cartao.issuer_id && { issuer_id: cartao.issuer_id }),
            } : {}),
            external_reference: venda.referencia,
            payer: { email },
          },
          requestOptions: { idempotencyKey: venda.referencia },
        });

    if (!pagamentoMp.id || pagamentoMp.external_reference !== venda.referencia ||
        pagamentoMp.currency_id !== "BRL" ||
        Math.round(Number(pagamentoMp.transaction_amount) * 100) !== Math.round(Number(venda.valor) * 100)) {
      throw new Error("A cobrança não corresponde à venda.");
    }
    const status = ["approved", "pending", "in_process", "rejected", "cancelled", "refunded", "charged_back"]
      .includes(pagamentoMp.status) ? pagamentoMp.status : "pending";
    await conexao.query(
      "UPDATE Tbl_Venda SET mp_payment_id = ?, status_pagamento = ? WHERE id = ?",
      [String(pagamentoMp.id), status, venda.id]
    );
    await conexao.commit();
    return { ...pagamentoMp, status };
  } catch (erro) {
    await conexao.rollback();
    throw erro;
  } finally {
    conexao.release();
  }
}
//autenticar token

router.use(autenticar)

//Registra as quatro rotas do CRUD em uma entidade

function crud(caminho, { criar, buscar, listar, atualizar: upd, deletar }) {
  if (criar)   router.post(`/${caminho}`, criarCtl(criar));
  if (listar)  router.get(`/${caminho}`, consultar(listar));
  if (buscar)  router.get(`/${caminho}/:id`, consultar(buscar));
  if (upd)     router.put(`/${caminho}/:id`, atualizarCtl(upd));
  if (deletar) router.delete(`/${caminho}/:id`, apagar(deletar));
}

async function exigirAcessoAVendas(req, res, next){
  try{
    const autorizado = await funcionarioRepo.temAcessoAVendas(req.usuario.id);

    if (!autorizado){
      return res.status(403).json({
        error: "Você não tem permissão para consultar todas as vendas."
      })
    }
    return next();
  }catch(erro){
    return next(erro);
  }
}

const cliente = require("../repositories/clienteRepository");
crud("clientes", {
  criar: cliente.criarCliente,
  buscar: cliente.buscarClientePorId,
  listar: cliente.listarClientes,
  atualizar: cliente.atualizarCliente,
  deletar: cliente.deletarCliente,
});

const produto = require("../repositories/produtoRepository");
const venda = require("../repositories/vendaRepository");
crud("produtos", {
  criar: produto.cadastroProduto,
  buscar: produto.listaProdutosPorId,
  listar: produto.listarProdutos,
  atualizar: produto.atualizarProduto,
  deletar: produto.deletarProduto,
});

const estoque = require("../repositories/estoqueRepository");
const { error } = require("console");
crud("estoque", {
  criar: estoque.criarEstoque,
  buscar: estoque.buscarEstoquePorId,
  listar: estoque.listarEstoque,
  atualizar: estoque.atualizarEstoque,
  deletar: estoque.deletarEstoque,
});

//FUNÇÃO PARA VALIDAÇÃO DE IDADE
function validarIdade(dataNascimento) {
  if (typeof dataNascimento !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dataNascimento)){
      return "Informe uma data de nascimento válida."
    }

    const nascimento = new Date(`${dataNascimento}T00:00:00Z`);

    if (Number.isNaN(nascimento.getTime()) || 
      nascimento.toISOString().slice(0, 10) !== dataNascimento
  ){
    return "Informe uma data de nascimento válida";
  }
  const hoje = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "america/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());

  if (dataNascimento > hoje){
    return "A data de nascimento não pode estar no futuro.";
  }

  const [ano, mes, dia] = dataNascimento.split("-").map(Number);
  const [anoAtual, mesAtual, diaAtual] = hoje.split("-").map(Number);

  const fezAniversario = mesAtual > mes || 
    (mesAtual === mes && diaAtual >= dia);
  const idade = anoAtual - ano - (fezAniversario ? 0 : 1);

  return idade < 18 ? "Você precisa ter 18 anos ou mais para se cadastrar" : null; 

}
router.post("/estoque/repor", criarCtl(estoque.reporEstoque));

// Limita a consulta de contingência ao provedor por pagamento e por processo.
const consultasRecentes = new Set();

router.get("/pedidos/:referencia", async (req, res, next) => {
  try {
    res.set("Cache-Control", "private, no-store");
    const { referencia } = req.params;
    const consultarPedido = () => vendaRepository.VendaStatusReferencia(referencia, req.usuario.id);
    let pedido = await consultarPedido();
    if (!pedido) return res.status(404).json({ error: "Pedido não encontrado." });

    const id = pedido.mp_payment_id;
    if (id && ["pending", "in_process"].includes(pedido.status) && !consultasRecentes.has(id)) {
      consultasRecentes.add(id);
      setTimeout(() => consultasRecentes.delete(id), 15000).unref();
      try {
        const { payment } = criarClientesMercadoPago();
        const pagamento = await payment.get({ id });
        if (String(pagamento.id) === String(id) && pagamento.external_reference === referencia &&
            pagamento.status !== pedido.status) {
          await atualizarStatusConfirmado(pedido, pagamento);
        }
      } catch (erro) {
        console.warn("Falha ao consultar status no Mercado Pago:", erro.message);
      }
      pedido = await consultarPedido();
      if (!pedido) return res.status(404).json({ error: "Pedido não encontrado." });
    }
    return res.json({ status: pedido.status });
  } catch (erro) {
    return next(erro);
  }
});

//Routes para vendas
router.get("/vendas", exigirAcessoAVendas, consultar(venda.listarVendas));
router.post("/vendas", async (req, res) => {
  try {
    const itens = req.body?.itens;
    if (!Array.isArray(itens) || itens.length === 0) {
      return res.status(400).json({ error: "O carrinho está vazio ou inválido." });
    }
    if (itens.some((item) => !Number.isInteger(item?.produtoId) || item.produtoId <= 0 ||
        item.produtoId > 2147483647 || !Number.isInteger(item.quantidade) ||
        item.quantidade <= 0 || item.quantidade > 2147483647)) {
      return res.status(400).json({ error: "Produto ou quantidade inválida." });
    }

    const clientes = await clienteRepository.buscarClientePorUsuarioId({
      id_Usuario: req.usuario.id,
    });

    if (!clientes[0]) {
      return res.status(404).json({ error: "Cliente não encontrado." });
    }

    const { tentativa } = req.body;
    if (tentativa !== undefined && (typeof tentativa !== "string" ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(tentativa))) {
      return res.status(400).json({ error: "Identificador de tentativa inválido." });
    }
    const id = await vendaRepository.criarVendaOnline(clientes[0].id, itens, tentativa);
    return res.status(201).json({ status: true, id });
  } catch (erro) {
    if (erro.status === 400) {
      return res.status(400).json({ error: erro.message });
    }
    console.error("Erro ao criar venda online:", erro);
    return res.status(500).json({ error: "Não foi possível criar a venda." });
  }
});

//Routes para perfil

router.get("/perfil", async (req, res) => {
  const perfil = await usuarioRepo.buscarPerfilUsuario({id: req.usuario.id});
  if(!perfil) return res.status(404).json({error: "Usuário não encontrado"});
  res.json(perfil);
});

router.put("/perfil", validarTelefone, async (req, res, next) => {
  try {
    const { nome, email, data_Nasc, telefone } = req.body;

    if (!nome?.trim() || !email?.trim() || !data_Nasc) {
      return res.status(400).json({ error: "Preencha nome, e-mail e data de nascimento." });
    }

    const perfil = await usuarioRepo.atualizarPerfilUsuario({
      id: req.usuario.id,
      nome: nome.trim(),
      email: email.trim(),
      data_Nasc,
      telefone,
    });

    if (!perfil) return res.status(404).json({ error: "Usuário não encontrado" });
    return res.json(perfil);
  } catch (erro) {
    return next(erro);
  }
});

//Rotas para pedido via token

router.get("/perfil/pedidos", async (req,res, next) => {
  try{
    const pedidos = await vendaUsuario.pedidoToken({idUsuario: req.usuario.id});
    return res.json(pedidos)
  }catch(erro){
    next(erro)
  }
});

router.post("/perfil/logout",(req, res) => {
    res.json({
      mensagem: 'Logout realizado com sucesso!'
    });
  });

//Rotas de anonimizar dados de usuário

router.delete("/perfil", async (req, res, next) => {
  try{
    await usuarioRepo.anonimizarUsuario(req.usuario.id);
    return res.status(204).end();
  }catch(erro){
    return next(erro);
  }
})

const receberFoto = multer({
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 0 }
}).single("foto");

router.get("/perfil/foto_perfil", async (req, res, next) => {
  try {
    const foto = await usuarioRepo.fotoPerfil({ id: req.usuario.id });
    if (!foto) {
      return res.status(404).json({ error: "Foto de perfil não encontrada." });
    }
    return res.json({ foto_perfil: foto });
  } catch (erro) {
    return next(erro);
  }
});

router.put("/perfil/foto_perfil", (req, res, next) => {
  receberFoto(req, res, (erro) => {
    if (erro?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "A foto deve ter até 2 MB." });
    }
    if (erro || !req.file) {
      return res.status(400).json({ error: "Envie um arquivo no campo foto." });
    }
    return next();
  });
}, async (req, res, next) => {
  try {
    const { buffer, mimetype } = req.file;
    const assinatura = buffer.subarray(0, 8).toString("hex");
    const png = mimetype === "image/png" && assinatura === "89504e470d0a1a0a";
    const jpeg = mimetype === "image/jpeg" && assinatura.startsWith("ffd8ff");
    if (!png && !jpeg) {
      return res.status(415).json({ error: "Escolha uma imagem JPEG ou PNG." });
    }

    const foto = "data:" + mimetype + ";base64," + buffer.toString("base64");
    const atualizou = await usuarioRepo.atualizarFotoPerfil({ id: req.usuario.id, foto });
    if (!atualizou) {
      return res.status(404).json({ error: "Usuário não encontrado." });
    }
    return res.json({ foto_perfil: foto });
  } catch (erro) {
    return next(erro);
  }
});

//Rota de imagem de produto
router.post("/cadastro/produto/imagem", (req, res, next) => {
  receberFoto(req, res, (erro) => {
    if (erro?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "A imagem do produto deve ter até 2 MB." });
    }
    if (erro || !req.file) {
      return res.status(400).json({ error: "Envie um arquivo no campo foto." });
    }
    return next();
  });
}, async (req, res, next) => {
  try {
    const id = Number(req.query.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Informe um ID de produto válido." });
    }

    const { buffer, mimetype } = req.file;
    const assinatura = buffer.subarray(0, 8).toString("hex");
    const png = mimetype === "image/png" && assinatura === "89504e470d0a1a0a";
    const jpeg = mimetype === "image/jpeg" && assinatura.startsWith("ffd8ff");
    if (!png && !jpeg) {
      return res.status(415).json({ error: "Escolha uma imagem JPEG ou PNG." });
    }

    const foto_produto = "data:" + mimetype + ";base64," + buffer.toString("base64");
    const atualizou = await produtos.atualizarFotoProduto({ id, foto_produto });
    if (!atualizou) {
      return res.status(404).json({ error: "Produto não encontrado." });
    }
    return res.json({ id, foto_produto });
  } catch (erro) {
    return next(erro);
  }
});


//Routes para o dashboard
router.get("/dashboard/faturamento-tarja", dashboardController.getFaturamentoPorTarja);
router.get("/dashboard/faturamento-forma-pagamento", dashboardController.getFaturamentoPorFormadePagamento);

module.exports = router;

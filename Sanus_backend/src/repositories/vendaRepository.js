const { randomUUID, createHash } = require("node:crypto");
const db = require("../connection/db");

//Criando venda
async function criarVenda({id_Cliente, id_Funcionario, nfe, canal_Venda, forma_Pagamento, valor_Pago,
    valor_Recebido, situacao, itens
}){
    const [result] = await db.query(
        "CALL sp_RealizarVenda(?, ?, ?, ?, ? ,?, ?, ?, ?)",
        [id_Cliente, id_Funcionario, nfe, canal_Venda, forma_Pagamento, valor_Pago, valor_Recebido, situacao, JSON.stringify(itens)]
    );
    const vendaCriada = result[0][0];
    return {
        insertId: vendaCriada.id_Venda,
        valor: vendaCriada.valor,
    };
}

//VENDAS ONLINE
async function criarVendaOnline(idCliente, itens, tentativa) {
    // Mantém compatibilidade com clientes antigos que ainda não enviam tentativa.
    const produtos = itens.map(i => [i.produtoId, i.quantidade]).sort((a, b) => a[0] - b[0]);
    const hash = createHash("sha256").update(JSON.stringify([idCliente, tentativa, produtos])).digest("hex");
    const referencia = tentativa
        ? [hash.slice(0, 8), hash.slice(8, 12), hash.slice(12, 16), hash.slice(16, 20), hash.slice(20, 32)].join("-")
        : randomUUID();
    const conexao = await db.getConnection();

    try {
        await conexao.beginTransaction();
        if (tentativa) {
            // Serializa as criações do mesmo cliente, inclusive em servidores diferentes.
            await conexao.query("SELECT id FROM Tbl_Cliente WHERE id = ? FOR UPDATE", [idCliente]);
            const [anteriores] = await conexao.query(
                "SELECT id FROM Tbl_Venda WHERE id_Cliente = ? AND referencia = ? LIMIT 1",
                [idCliente, referencia]
            );
            if (anteriores.length) {
                await conexao.commit();
                return anteriores[0].id;
            }
        }
        const ids = [...new Set(itens.map((item) => item.produtoId))];
        const marcadores = ids.map(() => "?").join(", ");
        const [produtos] = await conexao.query(
            `SELECT id, preco FROM Tbl_Produto WHERE id IN (${marcadores})`,
            ids
        );
        const precosPorId = new Map(produtos.map((produto) => [produto.id, produto.preco]));
        let totalCentavos = 0;
        const itensComPreco = itens.map((item) => {
            const preco = precosPorId.get(item.produtoId);
            if (preco === undefined) {
                const erro = new Error(`Produto ${item.produtoId} não encontrado.`);
                erro.status = 400;
                throw erro;
            }

            totalCentavos += Math.round(Number(preco) * 100) * item.quantidade;
            return { ...item, valorUnitario: preco };
        });
        if (!Number.isSafeInteger(totalCentavos) || totalCentavos <= 0 || totalCentavos > 99999999) {
            const erro = new Error("O valor total da venda está fora do limite permitido.");
            erro.status = 400;
            throw erro;
        }

        const valor = (totalCentavos / 100).toFixed(2);


        const [result] = await conexao.query(
            `INSERT INTO Tbl_Venda
        (id_Cliente, valor, data_Venda, canal_Venda, status_pagamento, referencia)
        VALUES (?, ?, NOW(), 'Site', 'pending', ?)`,
            [idCliente, valor, referencia]
        );

        const idVenda = result.insertId;

        for (const item of itensComPreco) {
            await conexao.query(
                `INSERT INTO Tbl_Produto_Venda
                (id_Venda, id_Produto, qnt, valor_Unitario)
                VALUES (?, ?, ?, ?)`,
                [idVenda, item.produtoId, item.quantidade, item.valorUnitario]
            );
        }

        await conexao.commit();
        return idVenda;
    } catch (erro) {
        await conexao.rollback();
        throw erro;
    } finally {
        conexao.release();
    }
}

//Busca todas as vendas sem fitro
async function listarVendas(){
    const [result] = await db.query(
        "CALL sp_ViewVendas()"
    );
    return result[0];
}

//Criando função de buscar venda por id
async function buscarVendaPorId({id}){
    const [vendas] = await db.query(
        `SELECT id, id_Cliente, id_Funcionario, nfe, valor, data_Venda,
                canal_Venda AS canal_Venda, status_pagamento, referencia AS referencia, mp_payment_id
         FROM Tbl_Venda
         WHERE id = ?`,
        [id]
    );
    return vendas;
}

//Criando função de atualizar venda
async function atualizarVenda({id, id_Cliente, id_Funcionario, nfe, valor, data_Venda, canal_Venda}){
    const [result] = await db.query(
        `UPDATE Tbl_Venda
        SET id_Cliente = ?, id_Funcionario = ?, nfe = ?, valor = ?, data_Venda = ?, canal_Venda = ?
        WHERE id = ?`,
        [id_Cliente, id_Funcionario, nfe, valor, data_Venda, canal_Venda, id]
    );
    return result;
}

//Criando função para deletar venda
async function deletarVenda({id}){
    const [result] = await db.query(
        "DELETE FROM Tbl_Venda WHERE id = ?",
        [id]
    );
    return result;
}

async function faturamentoPorTarjaEMes() {
    const [result] = await db.query(`
        SELECT p.tarja,
        YEAR(v.data_Venda) AS ano,
        MONTH(v.data_Venda) AS mes, 
        SUM(pv.qnt * pv.valor_Unitario) AS total
        FROM Tbl_Venda v
        JOIN Tbl_Produto_Venda pv ON v.id = pv.id_Venda
        JOIN Tbl_Produto p ON pv.id_Produto = p.id
        GROUP BY p.tarja, mes
        ORDER BY mes
    `);
    return result;
}

async function faturamentoPorFormaPagamento() {
    const [result] = await db.query(`
        SELECT pg.forma_Pagamento, 
        YEAR(v.data_Venda) AS ano,
        MONTH(v.data_Venda) AS mes, SUM(pg.valor_Pago) AS total
        FROM Tbl_Pagamento_Venda pg
        JOIN Tbl_Venda v ON pg.id_Venda = v.id
        GROUP BY pg.forma_Pagamento, mes
        ORDER BY mes
    `);
    return result;
}

//Vai buscar as vendas por usuario via token

async function pedidoToken({idUsuario}){
    const [resultado] = await db.query(
                `
        SELECT
            v.referencia,
            v.data_Venda,
            v.valor,
            v.status_pagamento
        FROM Tbl_Venda v
        INNER JOIN Tbl_Cliente c ON c.id = v.id_Cliente
        WHERE c.id_Usuario = ?
        ORDER BY v.data_Venda DESC
        `,
        [idUsuario]
    );
    return resultado;
}

async function VendaStatusReferencia(referencia, idUsuario){
    const [pedidos] = await db.query(`
        SELECT v.status_pagamento AS status, v.mp_payment_id, v.valor
        FROM Tbl_Venda v
        JOIN Tbl_Cliente c ON c.id = v.id_Cliente
        WHERE v.referencia = ? AND c.id_Usuario = ?
        LIMIT 1
        `,
        [referencia, idUsuario]
    );

    return pedidos[0] ?? null;
}

//Utilizando todas as funções
module.exports = {
    criarVenda,
    criarVendaOnline,
    buscarVendaPorId,
    listarVendas,
    atualizarVenda,
    deletarVenda,
    faturamentoPorTarjaEMes,
    faturamentoPorFormaPagamento,
    pedidoToken,
    VendaStatusReferencia
};



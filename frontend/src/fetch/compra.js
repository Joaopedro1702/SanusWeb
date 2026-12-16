async function enviarPagamento(dados) {
    const resposta = await fetch(`${API_URL}/pagamentos`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("sanus_token")}`,
        },
        body: JSON.stringify({ itens: itensDoCarrinho(), ...dados }),
    });
    const pagamento = await resposta.json();
    if (!resposta.ok) throw new Error(pagamento.error || pagamento.erro ||"Não foi possível processar o pagamento.");
    return pagamento;
}

let cartaoEmProcessamento = false;

async function processarCartao(dadosCartao) {
    if (cartaoEmProcessamento || referenciaPixAtual || pixEmGeracao){
        exibirMensagem("Já existe um pagamento em andamento", "warning");
        return;
    }

    cartaoEmProcessamento = true;

    const botao = document.getElementById("payButton");
    if(botao) botao.disabled = true;
    try {
        const modalidade = modalidadeSelecionada === "debit" ? "debito" : "credito";
        const parcelas = modalidade === "debito" ? 1 : Number(dadosCartao.installments);

        if (!Number.isInteger(parcelas) || parcelas < 1) {
            exibirMensagem("Selecione uma quantidade v?lida de parcelas.", "warning");
            return;
        }

        const itens = itensDoCarrinho();
        const venda = await criarVenda(itens);
        const pagamento = await enviarPagamento({
            pedidoId: venda.id,
            tipo: "cartao",
            cartao: {
                modalidade: modalidade,
                token: dadosCartao.token,
                payment_method_id: dadosCartao.paymentMethodId,
                issuer_id: dadosCartao.issuerId,
                installments: parcelas,
            },
        });
        if (tratarResultado(pagamento, itens, venda.tentativa)) return;
        exibirMensagem("Pagamento em análise. Aguarde a confirmação.", "info");
        monitorarPix();
    } catch (error) {
        console.error(error);
        exibirMensagem(error.message, "error");
    } finally {
        cartaoEmProcessamento = false;

        if (botao) {
            botao.disabled = false;
        }
    }
}

// A chave sobrevive ao recarregamento. Nunca armazenamos os dados do cartão.
function chaveCheckout(itens) {
    const produtos = [...itens].sort((a, b) => a.produtoId - b.produtoId);
    return `sanus_checkout:${getCartKey()}:${JSON.stringify(produtos)}`;
}

function encerrarTentativa(referencia) {
    const compra = JSON.parse(sessionStorage.getItem("sanus_compra_atual") || "null");
    if (compra?.referencia !== referencia || compra.usuario !== getCartKey()) return;
    const chave = chaveCheckout(compra.itens);
    if (localStorage.getItem(chave) === compra.tentativa) localStorage.removeItem(chave);
    sessionStorage.removeItem("sanus_compra_atual");
}

function tratarResultado(pagamento, itens, tentativa) {
    const { referencia, status } = pagamento;
    if (!referencia) throw new Error("Pagamento sem referência. Consulte seus pedidos.");
    salvarCompraAtual(referencia, itens, tentativa);
    if (["rejected", "cancelled", "refunded", "charged_back"].includes(status)) {
        encerrarTentativa(referencia);
        exibirMensagem("Pagamento encerrado. Confira seus pedidos antes de tentar novamente.", "error");
        return true;
    }
    referenciaPixAtual = referencia;
    if (status === "approved") {
        window.location.assign(`${window.ROOT_PATH}sucesso/index.html?referencia=${encodeURIComponent(referencia)}`);
        return true;
    }
    return false;
}

async function criarVenda(itens) {
    const chave = chaveCheckout(itens);
    function obterTentativa() {
        const existente = localStorage.getItem(chave);
        if (existente) return existente;
        const nova = crypto.randomUUID();
        localStorage.setItem(chave, nova);
        return nova;
    }
    const tentativa = navigator.locks
        ? await navigator.locks.request(chave, obterTentativa)
        : obterTentativa();
    const resposta = await fetch(`${API_URL}/vendas`, {
        method: 'POST',
        headers: {
            "content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("sanus_token")}`,
        },
        body: JSON.stringify({ itens, tentativa })
    });
    const venda = await resposta.json();

    if(!resposta.ok || !venda.id){
        throw new Error(venda.error || "Não foi possível criar a venda.");

    }
    return { ...venda, tentativa };
}
let pixEmGeracao = false;

async function processarPix() {
    if (pixEmGeracao || referenciaPixAtual || cartaoEmProcessamento) {
        return;
    }
    pixEmGeracao = true;
    const status = document.getElementById("pixStatus");
    const botaoGerar = document.getElementById("generatePixButton");
    if (botaoGerar) botaoGerar.disabled = true;
    status.textContent = "Gerando o Pix…";

    try {
        const itens = itensDoCarrinho();
        const venda = await criarVenda(itens);
        const pagamento = await enviarPagamento({ tipo: "pix", pedidoId: venda.id });
        if (tratarResultado(pagamento, itens, venda.tentativa)) {
            status.textContent = "Consulte o status em Meus pedidos.";
            return;
        }
        monitorarPix();
        const qrCode = document.getElementById("pixQrCode");
        const copiar = document.getElementById("copyPixButton");
        const codigo = document.getElementById("pixCode");
        qrCode.hidden = !pagamento.qrCodeBase64;
        if (qrCode.hidden) {
            qrCode.removeAttribute("src");
        } else {
            qrCode.src = `data:image/png;base64,${pagamento.qrCodeBase64}`;
        }
        codigo.textContent = pagamento.qrCode || "";
        codigo.hidden = !pagamento.qrCode;
        copiar.dataset.pixCode = codigo.textContent;
        copiar.disabled = codigo.hidden;
        if (qrCode.hidden && codigo.hidden) {
            status.textContent = "Pagamento em análise. Aguardando confirmação.";
            return;
        }
        status.textContent = "Use o Pix para concluir o pagamento.";

    } catch (error) {
        console.error(error);
        status.textContent = "Não foi possível gerar o Pix. Tente novamente.";
        exibirMensagem(error.message, "error");
    } finally {
        pixEmGeracao = false;
        if (botaoGerar) botaoGerar.disabled = Boolean(referenciaPixAtual);
    }
}

let timerConsulta;
let consultaAtiva;

function configurarRetomadaPagamento() {
    function retomar() {
        if (document.visibilityState === "visible" && referenciaPixAtual && !consultaAtiva) {
            retomarMonitoramento();
        }
    }
    document.addEventListener("visibilitychange", retomar);
    window.addEventListener("pageshow", retomar);
}

async function monitorarPix(tentativa = 0) {
    if (!referenciaPixAtual) return;

    if (timerConsulta) window.clearTimeout(timerConsulta);
    if (consultaAtiva === referenciaPixAtual) return;
    const limite = 100;
    const referencia = referenciaPixAtual;

    if (tentativa >= limite) {
        const botao = document.getElementById("btnConsultarPix");

        if (botao) botao.hidden = false;
        exibirMensagem(
            "Tempo de consulta encerrado. Consulte seus pedidos antes de pagar novamente.",
            "warning"
        );
        return;
    }

    consultaAtiva = referencia;
    try {
        const resposta = await fetch(
            `${API_URL}/pedidos/${encodeURIComponent(referencia)}`,
            {
                cache: "no-store",
                signal: AbortSignal.timeout(10000),
                headers: {
                    Authorization: `Bearer ${localStorage.getItem("sanus_token")}`
                }
            }
        );

        if ([401, 403, 404].includes(resposta.status)) {
            const botao = document.getElementById("btnConsultarPix");
            if (botao) botao.hidden = false;
            exibirMensagem(
                "Não foi possível acessar o pedido.",
                "error"
            );
            return;
        }

        if (!resposta.ok) {
            throw new Error("Erro ao consultar pagamento.");
        }

        const pedido = await resposta.json();

        if (referencia !== referenciaPixAtual) return;

        if (pedido.status === "approved") {
            window.location.assign(
                `${window.ROOT_PATH}sucesso/index.html?referencia=${encodeURIComponent(referencia)}`
            );
            return;
        }

        if (["rejected", "cancelled", "refunded", "charged_back"]
            .includes(pedido.status)) {

            referenciaPixAtual = null;
            encerrarTentativa(referencia);
            const botaoGerar = document.getElementById("generatePixButton");
            if (botaoGerar) botaoGerar.disabled = false;

            exibirMensagem(
                "O pagamento foi encerrado.",
                "error"
            );
            return;
        }

    } catch (error) {
        console.error("Erro ao consultar pagamento:", error);
    } finally {
        if (consultaAtiva === referencia) consultaAtiva = null;
    }

    if (referencia === referenciaPixAtual) {
        timerConsulta = window.setTimeout(() => {
            monitorarPix(tentativa + 1);
        }, 3000);
    }
}
async function verificarStatusPedido() {
    const referencia = new URLSearchParams(window.location.search).get("referencia");
    const statusElement = document.getElementById("paymentStatus");
    const orderElement = document.getElementById("orderId");
    if (!statusElement) return;

    if(!referencia){
        statusElement.textContent = "Não foi possível localizar a referência deste pagamento.";
        return;
    }

    if (orderElement) orderElement.textContent = referencia;
    const token = localStorage.getItem("sanus_token");
    if (!token) {
        statusElement.textContent = "Entre na sua conta para consultar o status do pedido.";
        return;
    }

    for (let tentativa = 0; tentativa < 10; tentativa += 1) {
        try {
            const resposta = await fetch(`${API_URL}/pedidos/${encodeURIComponent(referencia)}`, {
                cache: "no-store",
                signal: AbortSignal.timeout(10000),
                headers: { Authorization: `Bearer ${token}` },
            });
            const pedido = await resposta.json();
            if (!resposta.ok) throw new Error(pedido.error || "Falha ao consultar o pedido.");

            if (pedido.status === "approved") {
                statusElement.textContent = "Pagamento aprovado pelo Mercado Pago.";
                limparCarrinhoCompra(referencia);
                return;
            }
            if (["rejected", "cancelled", "refunded", "charged_back"].includes(pedido.status)) {
                statusElement.textContent = "O pagamento não foi aprovado. Você pode tentar novamente pelo carrinho.";
                return;
            }
            statusElement.textContent = "Pagamento recebido; aguardando confirmação do Mercado Pago…";
        } catch (error) {
            statusElement.textContent = error.message;
            if (tentativa === 9) return;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
    }
}

async function copyPixCode() {
    const codigo = document
        .getElementById("copyPixButton")
        ?.dataset.pixCode;

    if (!codigo) return;

    try {
        await navigator.clipboard.writeText(codigo);

        exibirMensagem(
            "Código PIX copiado.",
            "success"
        );
    } catch (error) {
        exibirMensagem(
            "Não foi possível copiar o código PIX.",
            "error"
        );
    }
}

function salvarCompraAtual(referencia, itens, tentativa){
    const compra = {
        referencia,
        itens,
        tentativa,
        usuario: getCartKey()
    };

    sessionStorage.setItem(
        "sanus_compra_atual",
        JSON.stringify(compra)
    );
}

function limparCarrinhoCompra(referencia) {
    const dados = sessionStorage.getItem("sanus_compra_atual");

    if (!dados) return;

    const compra = JSON.parse(dados);

    if (compra.referencia !== referencia) return;
    if (compra.usuario !== getCartKey()) return;

    const carrinhoAtual = JSON.stringify(itensDoCarrinho());

    if (compra.tentativa !== localStorage.getItem(chaveCheckout(compra.itens))) return;
    if (JSON.stringify(compra.itens) === carrinhoAtual) {
        saveCart([]);
    }

    encerrarTentativa(referencia);
}

function retomarMonitoramento(){
    if (!referenciaPixAtual) return;

    const botao = document.getElementById("btnConsultarPix");

    if (botao) botao.hidden = true;
    monitorarPix(0);
}

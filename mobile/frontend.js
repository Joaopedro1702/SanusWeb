const catalogo = [
    { id: 1, nome: "Algodão hidrófilo", preco: 7.90, icone: "ph-first-aid" },
    { id: 2, nome: "Curativos adesivos", preco: 9.90, icone: "ph-band-aids" },
    { id: 3, nome: "Gaze estéril", preco: 6.50, icone: "ph-first-aid" },
    { id: 4, nome: "Protetor solar FPS 50", preco: 39.90, icone: "ph-sun" },
    { id: 5, nome: "Termômetro digital", preco: 29.90, icone: "ph-thermometer" },
    { id: 6, nome: "Soro fisiológico", preco: 12.90, icone: "ph-drop" },
];
const produtos = new Map(catalogo.map(produto => [produto.id, produto]));
const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const chaveCarrinho = "sanus_carrinho_demo";

function lerCarrinho() {
    try {
        const ids = JSON.parse(localStorage.getItem(chaveCarrinho));
        return Array.isArray(ids) ? ids.filter(id => produtos.has(id)) : [];
    } catch {
        return [];
    }
}

let carrinho = lerCarrinho();

function texto(id, valor) {
    const elemento = document.getElementById(id);
    if (elemento) elemento.textContent = valor;
}

function renderizarCarrinho() {
    document.querySelectorAll(".cart-count").forEach(contador => {
        contador.textContent = carrinho.length;
    });

    const total = moeda.format(carrinho.reduce((soma, id) => soma + produtos.get(id).preco, 0));
    texto("cartSubtotal", total);
    texto("cartTotal", total);
    texto("checkoutTotal", total);

    const lista = document.getElementById("cartItemsList");
    if (!lista) return;
    lista.replaceChildren();
    if (!carrinho.length) {
        const vazio = document.createElement("p");
        vazio.textContent = "Seu carrinho está vazio.";
        lista.append(vazio);
        return;
    }

    carrinho.forEach((id, indice) => {
        const produto = produtos.get(id);
        const item = document.createElement("div");
        item.className = "cart-item";
        const descricao = document.createElement("strong");
        descricao.textContent = `${produto.nome} · ${moeda.format(produto.preco)}`;
        const remover = document.createElement("button");
        remover.className = "btn-back";
        remover.type = "button";
        remover.textContent = "Remover";
        remover.addEventListener("click", () => {
            carrinho.splice(indice, 1);
            salvarCarrinho();
        });
        item.append(descricao, remover);
        lista.append(item);
    });
}

function salvarCarrinho() {
    try {
        localStorage.setItem(chaveCarrinho, JSON.stringify(carrinho));
    } catch {
        window.alert("O navegador não conseguiu salvar o carrinho neste dispositivo.");
    }
    renderizarCarrinho();
}

function filterProducts() {
    const grade = document.getElementById("productGrid");
    if (!grade) return;
    const busca = document.getElementById("searchInput")?.value.trim().toLocaleLowerCase("pt-BR") || "";
    const encontrados = catalogo.filter(produto => produto.nome.toLocaleLowerCase("pt-BR").includes(busca));
    grade.replaceChildren();

    if (!encontrados.length) {
        const aviso = document.createElement("p");
        aviso.textContent = "Nenhum produto encontrado.";
        grade.append(aviso);
    }

    for (const produto of encontrados) {
        const card = document.createElement("article");
        card.className = "product-card";
        card.innerHTML = `
            <div class="product-img-box"><i class="ph ${produto.icone}" aria-hidden="true"></i></div>
            <h3>${produto.nome}</h3>
            <div class="price-box"><div class="current-price">${moeda.format(produto.preco)}</div></div>
            <div class="card-actions"><button type="button" class="btn btn-primary btn-block">ADICIONAR</button></div>`;
        card.querySelector("button").addEventListener("click", () => {
            carrinho.push(produto.id);
            salvarCarrinho();
        });
        grade.append(card);
    }
}

document.addEventListener("DOMContentLoaded", () => {
    const busca = document.getElementById("searchInput");
    if (busca) {
        const consulta = new URLSearchParams(location.search).get("q");
        if (consulta !== null) busca.value = consulta;
        if (document.getElementById("productGrid")) {
            busca.addEventListener("input", filterProducts);
        } else {
            busca.addEventListener("keydown", event => {
                if (event.key !== "Enter") return;
                const pagina = new URL(`${window.ROOT_PATH || ""}produtos/index.html`, location.href);
                pagina.searchParams.set("q", busca.value.trim());
                location.assign(pagina);
            });
        }
    }
    filterProducts();
    renderizarCarrinho();
});

window.addEventListener("pageshow", () => {
    carrinho = lerCarrinho();
    renderizarCarrinho();
});

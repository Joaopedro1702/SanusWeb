import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../frontend/', import.meta.url));
const destination = resolve(process.argv[2] || fileURLToPath(new URL('./dist/', import.meta.url)));
const pages = ['', 'ajuda', 'carrinho', 'checkout', 'contato', 'produtos', 'termos', 'trabalhe'];

for (const page of pages) {
    const filename = join(page, 'index.html');
    const prefix = page ? '../' : '';
    let html = await readFile(join(source, filename), 'utf8');
    html = html
        .replace(/<!-- MODAL DE AUTENTICAÇÃO -->[\s\S]*?(?=<footer)/, '')
        .replace(/<button\b[^>]*data-profile-button[^>]*>[\s\S]*?<\/button>\s*/, '')
        .replace(/<script src="[^"]*(?:mercadopago\.com|sweetalert2|src\/scripts\/data\.js|src\/fetch\/compra\.js)[^"]*"><\/script>\s*/g, '')
        .replace(/ onkeyup="filterProducts\([^"]*\)"/g, '')
        .replace(/placeholder="Buscar medicamento ou receita\.\.\."/g, 'placeholder="Buscar no catálogo…"');

    if (page === 'checkout') {
        html = html.replace(/<main id="app">[\s\S]*?<\/main>/, `<main id="app">
        <section class="container section-padding">
            <div class="checkout-card">
                <h1 class="checkout-title">RESUMO DO CARRINHO</h1>
                <p>Catálogo demonstrativo. Compras e pagamentos estão indisponíveis nesta versão.</p>
                <div class="checkout-summary-box">
                    <div class="summary-row total-row"><span>TOTAL ESTIMADO</span><span id="checkoutTotal">R$ 0,00</span></div>
                </div>
                <a href="../carrinho/index.html" class="btn btn-outline">VOLTAR AO CARRINHO</a>
            </div>
        </section>
    </main>`);
    }

    if (page === 'carrinho') {
        html = html.replace('FINALIZAR COMPRA</a>', 'VER RESUMO</a>')
            .replace('RESUMO DO PEDIDO', 'RESUMO DO CARRINHO')
            .replace(/<div class="summary-row"><span>Frete<\/span>.*?<\/div>\s*/, '');
    }

    const mensagens = {
        ajuda: 'O envio de mensagens para o suporte está indisponível nesta versão.',
        contato: 'O formulário de contato está indisponível nesta versão.',
        trabalhe: 'O envio de currículos está indisponível nesta versão.',
    };
    if (mensagens[page]) {
        html = html.replace(/(<div class="content-box">)[\s\S]*?(?=<\/section>)/,
            `$1<p>${mensagens[page]}</p></div>\n        `);
    }

    if (page === '' || page === 'produtos') {
        html = html.replace('<div class="product-grid" id="productGrid">', '<p>Catálogo demonstrativo com preços ilustrativos.</p>\n                <div class="product-grid" id="productGrid">');
    }

    if (page === '') {
        html = html.replace('<div class="hero-badge">SUPER PROMOÇÃO</div>', '')
            .replace('35% DE DESCONTO', 'CATÁLOGO SANUS')
            .replace('EM PRODUTOS FARMACÊUTICOS E SUPLEMENTOS PARA A SUA SAÚDE E IMUNIDADE', 'Explore o catálogo demonstrativo e monte seu carrinho.')
            .replace(/<div class="container service-features">[\s\S]*?(?=<section class="container section-padding">)/, '');
    }

    if (html.includes('authModal') || html.includes('acessarPerfil(') || !html.includes(`src="${prefix}src/scripts/main.js"`)) {
        throw new Error(`A página ${filename} precisa ser revisada para o modo sem servidor.`);
    }
    await mkdir(join(destination, page), { recursive: true });
    await writeFile(join(destination, filename), html);
}

await cp(join(source, 'src/styles'), join(destination, 'src/styles'), { recursive: true });
await cp(join(source, 'src/icons'), join(destination, 'src/icons'), { recursive: true });
await copyFile(join(source, 'manifest.webmanifest'), join(destination, 'manifest.webmanifest'));
await mkdir(join(destination, 'src/scripts'), { recursive: true });
await copyFile(new URL('./frontend.js', import.meta.url), join(destination, 'src/scripts/main.js'));

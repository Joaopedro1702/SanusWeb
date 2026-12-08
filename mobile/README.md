# Sanus para Android e iPhone

O aplicativo usa as páginas e os estilos de `frontend/` com um catálogo demonstrativo e um carrinho salvo no dispositivo. A distribuição móvel contém apenas o frontend. Login, cadastro, compras e pagamentos estão indisponíveis nesta versão. Fontes e ícones do site usam CDN quando há conexão.

## Android

Para compilar, instale Node.js 20 ou superior, JDK 17 e Android SDK 36. Configure `ANDROID_HOME` ou abra `mobile/android` no Android Studio e selecione o SDK.

A partir da raiz do repositório:

```sh
cd mobile/android
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

A compilação gera a versão estática do frontend e a inclui no APK. No Android Studio, use **Run** para instalar em um dispositivo.

## iPhone

Gere o frontend estático a partir da raiz do repositório:

```sh
node mobile/build-frontend.mjs
```

Publique o conteúdo de `mobile/dist/` em um endereço HTTPS. No Safari, abra esse endereço e escolha **Compartilhar → Adicionar à Tela de Início**. Ative **Abrir como App da Web** quando o Safari mostrar a opção.

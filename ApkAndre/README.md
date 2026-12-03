# Estante do André

Leitor local de partituras PDF com rolagem automática e metrônomo.

O modo foco amplia a partitura para ocupar a tela e deixa apenas um botão discreto para sair; ajuste rolagem e metrônomo antes de ativá-lo. Ao abrir PDFs com texto selecionável, o leitor tenta localizar uma indicação explícita de andamento (como `♩ = 90`) e ajustar o metrônomo. Partituras digitalizadas como imagem precisam de ajuste manual; confira também eventuais mudanças de andamento ao longo da música.

## Testar no computador

Abra `index.html` em um navegador, escolha um PDF e use os controles de rolagem e metrônomo. Os arquivos não são enviados para um servidor. Mantenha `assets/pdf-offline.js` junto dos outros arquivos para abrir PDFs sem conexão.

## Publicação no GitHub Pages

O leitor está disponível em `https://alebitencourt.github.io/CifraMusicos/ApkAndre/`, separado da página principal do CifraMusicos. No iPhone, abra esse endereço no Safari:

1. Toque em **Compartilhar**.
2. Escolha **Adicionar à Tela de Início**.
3. Toque em **Adicionar**.

Depois da primeira abertura online, o app shell e o leitor PDF ficam disponíveis offline. Os PDFs escolhidos pelo aluno permanecem no aparelho e precisam ser abertos novamente após fechar o app.

## Publicar em um repositório separado (opcional)

O workflow em `.github/workflows/pages.yml` publica os arquivos deste diretório como um site GitHub Pages. Coloque o conteúdo desta pasta na raiz de um repositório GitHub e use a branch `main`; em **Settings → Pages**, selecione **GitHub Actions** como fonte de publicação. O repositório e o site ficarão públicos.

Depois que a execução do workflow terminar, abra o endereço HTTPS do novo site no Safari. O site precisa de HTTPS para poder ser instalado.

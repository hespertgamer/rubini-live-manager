# Rubini Live Manager

Aplicativo desktop local para Windows. O manager usa o protocolo DevTools do Chrome para ler a página do jogo e acionar Fury. Não requer extensão, código de vínculo ou servidor web.

## Executar

Requer Node.js 22 ou superior e Google Chrome. Na pasta do projeto, execute `pnpm install` e `pnpm start`. Use **Abrir Chrome** no cartão da conta. Para abrir a primeira conta ao iniciar, use `pnpm start -- --open-first`.

Cada cadastro usa um perfil permanente em `data/profiles-chrome/<id>`. Cookies e login permanecem nesse perfil enquanto a sessão do site for válida. O manager associa o perfil ao cadastro pelo ID local e exibe o nickname lido no jogo.

O manager busca automaticamente, a cada 20 segundos, perfis Chrome abertos com DevTools e páginas Rubini autenticadas. Use **Buscar sessões abertas** para solicitar uma busca imediata. Perfis encontrados são associados pelo caminho e pelo nickname, sem copiar cookies ou credenciais. O monitor acompanha as abas importadas enquanto estiver aberto. Se um cadastro importado for removido, ele não será recriado automaticamente.

O Chrome comum, aberto sem DevTools, não disponibiliza sua sessão ao manager. Nesse caso a busca informa a limitação. Para um perfil gerenciado, feche o Chrome normalmente e use **Abrir Chrome**. Para perfis externos, a descoberta exige que o Chrome original já esteja aberto com DevTools e um diretório de dados explícito.

Se o login da Twitch falhar no Chrome monitorado, feche normalmente o Chrome desse perfil, clique em **Login manual** e faça login. Ao terminar, feche as janelas desse perfil e clique em **Abrir Chrome**. O login manual usa o mesmo perfil. O site pode expirar ou revogar a sessão.

Um Chrome já aberto sem DevTools não aceita uma conexão DevTools posterior. O manager informa essa condição. Feche normalmente a janela desse perfil e use **Abrir Chrome** para iniciar o monitoramento. O manager não encerra processos do navegador automaticamente.

## Reconexão em manutenção

Com **Reconexão automática** habilitada, o manager detecta páginas de manutenção ou erros de conexão do Rubini e tenta recarregá-las a cada cinco minutos. Se o jogo redirecionou para uma página de manutenção, o manager retorna à rota do jogo quando a página voltar. O monitor para de recarregar quando a página deixa de indicar manutenção.

A reconexão exige o Chrome com DevTools disponível e o manager aberto. Se o site exigir novo login, faça login normalmente.

## Automação de bags

Ative **Abrir e desmontar bags** no cartão da conta. A opção começa desativada e pede confirmação ao ativar, pois o desmanche é irreversível no jogo.

Configure o campo **Abrir ao acumular** em cada conta. O valor inicial é 20 bags. Ao atingir o limite, o manager solicita a abertura de todas as disponíveis, confirma os equipamentos recomendados quando houver e desmonta os itens elegíveis restantes em lotes. Se a bolsa limitar a abertura, o ciclo continua com as bags restantes após liberar espaço. Itens bloqueados, únicos, ocultos ou ainda sinalizados como melhores são preservados.

Quando não há bags disponíveis, o manager também verifica a ocupação do inventário. Ao atingir 50% da capacidade, verifica os equipamentos recomendados e depois desmonta os itens elegíveis. A verificação aguarda a capacidade informada pelo jogo.

Em **Ação do inventário**, escolha Desativada, Desmontar ou Vender. A venda utiliza os mesmos limites e a verificação de equipamentos. Apenas uma ação pode estar ativa por conta.

## Bestiário automático

Ative **Bestiário automático** na conta desejada. O manager começa na fase atual e percorre as fases do episódio, medindo a quantidade de abates por espécie e a duração de cada passagem. Ao atingir a quantidade configurada naquela fase, segue para a próxima fase pendente. Se o usuário mudar de fase ou reiniciar o manager, o progresso é reconciliado com a fase atual.

Configure **Passagens por fase para média** entre 1 e 20. O padrão é 5. Passagens iniciadas antes da conexão são descartadas da média. Após medir as fases comuns, o manager estima uma rota para atingir a marca final de todas as espécies pendentes usando os abates por passagem e a duração média. A solução contínua é arredondada para clears inteiros e recalculada conforme os abates reais. O painel mostra a rota e o tempo estimado. A última fase do episódio fica reservada ao boss e só é acessada após completar o bestiário. Ao desativar a função, o avanço automático permanece desligado.

## Coleta de eventos

Ative **Coletar Stream Chest** para coletar o baú da live quando aparecer. O manager consulta o estado do baú a cada segundo e usa o mesmo comando do botão do jogo, independentemente da posição na tela. O cartão mostra coletas e pontos confirmados, e o terminal registra as ações.

Ative **Coletar eventos automaticamente** no cartão da conta para coletar os eventos disponíveis durante a fase. O manager verifica a cada segundo e usa a ação de coleta do próprio jogo. O cartão acumula coletas, moedas, pó, itens e duração de bônus por multiplicador a partir dos créditos confirmados. Os totais são salvos localmente.

## Auto tier

Em **Configurar auto tier por personagem**, selecione o personagem e marque os espaços desejados. Ative **Auto tier** na conta. O manager verifica a peça equipada e usa uma cópia compatível não marcada pelo jogo como gasto sensível.

Cada tentativa pode consumir moedas e pó mesmo em caso de falha. A mesma cópia é tentada uma vez para cada tier da peça. **Liberar novas tentativas** permite reutilizar cópias após falhas. As cópias compatíveis com os espaços selecionados são preservadas da venda e do desmanche enquanto o auto tier estiver ativo.

## Busca de loot

Na conta conectada, abra **Busca de loot**, procure pelo nome ou ID e selecione o item. O manager ordena os episódios pela chance calculada por sorteio normal de item de bag, usando a formação e a sorte atuais.

O cálculo combina os pesos de raridade e a seleção do catálogo do próprio jogo por região, vocação e espaço. As fases de um mesmo episódio compartilham essa chance. A tabela indica episódios bloqueados. Garantias, armas forçadas, bags compradas e baús têm regras próprias. A porcentagem não representa chance de cair uma bag por monstro nem chance por hora.

## Navegação do manager

Selecione uma conta na lateral. Em **Automações**, configure os recursos e acompanhe seus estados. Em **Personagens**, consulte a formação e selecione os espaços do auto tier. **Gerenciar conta** reúne login, renomeação e remoção do cadastro. O botão **Terminal** leva ao log ao vivo.

O painel atualiza os estados sem reconstruir os controles a cada consulta. Em janelas estreitas, a lista de contas fica acima do painel.

## Histórico

O **Terminal de atividade** mostra os últimos 120 registros de todas as contas em ordem cronológica e se atualiza automaticamente. Desmarque **Acompanhar** para manter a posição de leitura. Abra **Histórico** no cartão de uma conta para consultar registros anteriores e filtrar por tipo ou fase.

A duração é estimada pelo tempo local entre a troca de fase observada e o clear, ou entre clears consecutivos da mesma fase. Quando o início não foi observado, a duração fica indisponível. Registros anteriores não recebem duração retroativa.

Os registros são salvos localmente em `data/history` no modo de desenvolvimento. O histórico mantém até 5.000 registros recentes por conta e começa a observar clears quando o manager conecta à sessão.

O fluxo aguarda as respostas do jogo. Se uma operação falhar ou sua resposta ficar incerta, a automação de bags pausa. Revise a bolsa e desative e reative a opção para retomar.

As assinaturas foram verificadas no código público do jogo. Os testes usam uma simulação e não executam desmanche real.

## Funcionamento

- `src/chrome.js` inicia o Chrome com um perfil independente e uma porta DevTools dinâmica em loopback. Descobre o endpoint pelo arquivo DevToolsActivePort e valida o identificador do navegador. Para portas fixas, confere o perfil no processo principal do Chrome.
- `src/telemetry.js` lê a identidade pública e os personagens em campo. A leitura depende da estrutura da página do Rubini. Os níveis são lidos do estado do jogo no iframe.
- `src/fury.js` identifica o botão Fury visível e habilitado. `src/game-click.js` envia o clique pelo DevTools e usa fallback DOM quando o ponteiro não está disponível. Uma entrega incerta não é repetida imediatamente.
- `src/monitor.js` verifica a sessão a cada três segundos. A automação pode ser pausada por conta. O manager precisa permanecer aberto.

A porta DevTools permite controle local do navegador. Outros programas locais podem acessar a sessão enquanto o Chrome monitorado estiver aberto. Não exponha essa porta à rede. O manager não lê senhas nem cookies.

Se o Chrome estiver instalado em outro local, defina `CHROME_PATH` com o caminho completo de chrome.exe. Os dados e perfis locais são ignorados pelo Git. Remover um cadastro preserva o diretório do perfil.

## Testes

Execute `pnpm test`. Os testes usam dados simulados e não executam ações no jogo.


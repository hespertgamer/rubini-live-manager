# Rubini Live Manager

Aplicativo desktop local para Windows. O manager usa o protocolo DevTools do Chrome ou do Edge para ler a página do jogo e acionar Fury. Não requer extensão, código de vínculo ou servidor web.

## Executar

Requer Node.js 22 ou superior e Google Chrome ou Microsoft Edge. Na pasta do projeto, execute `npm.cmd ci` e `npm.cmd start`. Escolha o navegador no cartão da conta e clique em **Abrir Chrome** ou **Abrir Edge**. Para abrir a primeira conta ao iniciar, use `npm.cmd start -- --open-first`.

Cada cadastro mantém um perfil por navegador em `data/profiles-chrome/<id>` e `data/profiles-edge/<id>`. A escolha é salva por conta e o Chrome é o padrão. Ao trocar, faça login no navegador escolhido se ele ainda não tiver uma sessão válida. O manager monitora o perfil selecionado e preserva o login do anterior.

O manager busca automaticamente, a cada 20 segundos, perfis do Chrome e do Edge abertos com DevTools e páginas Rubini autenticadas. Use **Buscar sessões** para solicitar uma busca imediata. Perfis encontrados são associados pelo caminho e pelo nickname, sem copiar cookies ou credenciais. As sessões importadas ficam vinculadas ao navegador original. Se um cadastro importado for removido, ele não será recriado automaticamente.

O botão de abertura inicia o perfil da conta com depuração remota. Se o perfil já estiver aberto sem conexão, o manager pede autorização para fechar e reabrir somente esse perfil. A abertura é confirmada após verificar a conexão.

Se a Twitch recusar o login, use **Gerenciar conta → Login manual**. O navegador reabre o mesmo perfil sem depuração remota. Após entrar no Rubini, use **Abrir Chrome** ou **Abrir Edge** e confirme a reabertura para retomar as automações.

Para importar uma sessão externa, use um diretório de dados dedicado e habilite a depuração remota do navegador. Abrir o painel DevTools com F12 não habilita essa conexão. A busca considera apenas as páginas do Rubini.

## Reconexão em manutenção

Com **Reconexão automática** habilitada, o manager detecta páginas de manutenção ou erros de conexão do Rubini e tenta recarregá-las a cada cinco minutos. Se o jogo redirecionou para uma página de manutenção, o manager retorna à rota do jogo quando a página voltar. O monitor para de recarregar quando a página deixa de indicar manutenção.

A reconexão exige o navegador com DevTools disponível e o manager aberto. Se o site exigir novo login, faça login normalmente.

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

- `src/chrome.js` inicia o navegador com um perfil independente e uma porta DevTools dinâmica em loopback. Descobre o endpoint pelo arquivo DevToolsActivePort e valida o identificador do navegador. Para portas fixas, confere o perfil no processo principal do navegador.
- `src/telemetry.js` lê a identidade pública e os personagens em campo. A leitura depende da estrutura da página do Rubini. Os níveis são lidos do estado do jogo no iframe.
- `src/fury.js` identifica o botão Fury visível e habilitado. `src/game-click.js` envia o clique pelo DevTools e usa fallback DOM quando o ponteiro não está disponível. Uma entrega incerta não é repetida imediatamente.
- `src/monitor.js` verifica a sessão a cada três segundos. A automação pode ser pausada por conta. O manager precisa permanecer aberto.

A porta DevTools permite controle local do navegador. Outros programas locais podem acessar a sessão enquanto o Chrome monitorado estiver aberto. Não exponha essa porta à rede. O manager não lê senhas nem cookies.

Para instalações em outros locais, defina `CHROME_PATH` com o caminho completo de chrome.exe ou `EDGE_PATH` com o de msedge.exe. Os dados e perfis locais são ignorados pelo Git. Remover um cadastro preserva os diretórios dos perfis.

## Testes

Execute `pnpm test`. Os testes usam dados simulados e não executam ações no jogo.


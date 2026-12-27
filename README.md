# Rubini Live Manager

Aplicativo desktop local para Windows. O manager usa o protocolo DevTools do Chrome ou do Edge para ler a página do jogo e acionar Fury. Não requer extensão, código de vínculo ou servidor web.

## Executar

Requer Node.js 22 ou superior e Google Chrome ou Microsoft Edge. Na pasta do projeto, execute `npm.cmd ci` e `npm.cmd start`. Escolha o navegador no cartão da conta e clique em **Abrir Chrome** ou **Abrir Edge**. Para abrir a primeira conta ao iniciar, use `npm.cmd start -- --open-first`.

Cada cadastro mantém um perfil por navegador em `data/profiles-chrome/<id>` e `data/profiles-edge/<id>`. A escolha é salva por conta e o Chrome é o padrão. Ao trocar, faça login no navegador escolhido se ele ainda não tiver uma sessão válida. O manager monitora o perfil selecionado e preserva o login do anterior.

O manager busca automaticamente, a cada 20 segundos, perfis do Chrome e do Edge abertos com DevTools e páginas Rubini autenticadas. Use **Buscar sessões** para solicitar uma busca imediata. Perfis encontrados são associados pelo caminho e pelo nickname, sem copiar cookies ou credenciais. As sessões importadas ficam vinculadas ao navegador original. Se um cadastro importado for removido, ele não será recriado automaticamente.

O botão de abertura inicia o perfil da conta com depuração remota. Se o perfil já estiver aberto sem conexão, o manager pede autorização para fechar e reabrir somente esse perfil. A abertura é confirmada após verificar a conexão.

Se a Twitch recusar o login, use **Gerenciar conta → Login manual**. O navegador reabre o mesmo perfil sem depuração remota. Após entrar no Rubini, use **Abrir Chrome** ou **Abrir Edge** e confirme a reabertura para retomar as automações.

Para importar uma sessão externa, use um diretório de dados dedicado e habilite a depuração remota do navegador. Abrir o painel DevTools com F12 não habilita essa conexão. A busca considera apenas as páginas do Rubini.

## Hunt

O cartão da conta mostra a hunt atual e as melhores fases desbloqueadas para XP/min, moedas/min e bags/min. O manager estima os três rendimentos com o cálculo dos status do jogo, usando a formação, o frenesi e os bônus atuais. Em caso de empate, prioriza a fase atual.

O manager exibe a posição da fase dentro do episódio. Por exemplo, a fase 66 aparece como **Episódio 7 · Fase 6** quando há dez fases por episódio.

Na aba **Hunt**, selecione **Por EXP**, **Por Gold** ou **Por Bag** e clique em **Ativar** para o modo escolhido. O manager desliga o avanço automático do jogo, escolhe a fase com maior rendimento para o objetivo e repete a avaliação a cada 30 minutos. A escolha fica salva por conta e a avaliação começa novamente ao abrir o manager. **Por Bestiário** usa a rota de abates descrita abaixo. Só um modo pode ficar ativo por conta. **Desativar hunt** encerra as trocas automáticas do manager.

## Bênção da Coruja

O manager compra automaticamente a **Bênção da Coruja** com as moedas da conta enquanto o jogo permitir. Cada compra acrescenta uma hora, até o limite de quatro horas. A compra funciona também com a hunt desligada. Em **Por Bag**, o manager pausa as compras. O cartão mostra o tempo restante e o histórico registra os gastos.

## Reconexão em manutenção

Com **Reconexão automática** habilitada, o manager detecta páginas de manutenção ou erros de conexão do Rubini e tenta recarregá-las a cada cinco minutos. Se o jogo redirecionou para uma página de manutenção, o manager retorna à rota do jogo quando a página voltar. O monitor para de recarregar quando a página deixa de indicar manutenção.

A reconexão exige o navegador com DevTools disponível e o manager aberto. Se o site exigir novo login, faça login normalmente.

## Automação de bags

Em **Automações**, escolha **Vender** ou **Desmanchar** em **Ação do inventário**. A opção começa desativada e pede confirmação ao ativar.

Em **Regras do inventário**, escolha a ação e procure os itens pelo nome ou ID no catálogo da conta conectada. **Não vender** e **Não desmanchar** protegem todas as cópias do item naquela ação. **Pode vender também** e **Pode desmanchar também** liberam cópias de peças equipadas para a ação escolhida. Adicionar um item à lista oposta move o item entre as listas da mesma ação.

Em **Não vender** ou **Não desmanchar**, escolha uma grade para proteger essa grade e todas as superiores. **Legendary** inclui **Sanguine** e **Grand Sanguine**. Clique na grade selecionada para desmarcá-la. Para incluir um item específico em qualquer lista, digite o nome ou ID e clique em **Adicionar**. A proteção tem prioridade sobre a liberação.

Use **Copiar listas para Desmanchar** ou **Copiar listas para Vender** para substituir as duas listas da outra ação. A janela abre a aba de destino para conferência e mantém a opção de tier 10 dessa aba. O manager salva automaticamente cada inclusão, remoção, cópia ou alteração da opção de tier 10.

Ao configurar uma lista ou marcar a opção de tier 10, o manager guarda as demais cópias de peças equipadas. Com a opção de tier 10 marcada, a liberação automática vale quando todos os personagens que usam a peça já estão no tier 10. O Auto tier mantém as reservas para peças que ainda precisam subir de tier. Ao esvaziar as duas listas e desmarcar a opção de tier 10, a ação volta aos critérios padrão.

Para espaços selecionados no Auto tier, atingir o tier 10 libera as cópias para venda e desmanche mesmo com a opção de tier 10 desmarcada. As listas de proteção e as reservas de outros espaços continuam sendo respeitadas.

Configure o campo **Abrir ao acumular** em cada conta. O valor inicial é 20 bags. Ao atingir o limite, o manager solicita a abertura de todas as disponíveis, confirma os equipamentos recomendados quando houver e aplica a ação escolhida aos itens elegíveis restantes em lotes. Se a bolsa limitar a abertura, o ciclo continua com as bags restantes após liberar espaço. Itens bloqueados, únicos, ocultos ou ainda sinalizados como melhores são preservados.

Quando não há bags disponíveis, o manager também verifica a ocupação do inventário. Ao atingir 50% da capacidade, verifica os equipamentos recomendados e depois vende ou desmancha os itens elegíveis. A verificação aguarda a capacidade informada pelo jogo.

Em **Ação do inventário**, escolha Desativada, Desmontar ou Vender. A venda utiliza os mesmos limites e a verificação de equipamentos. Apenas uma ação pode estar ativa por conta.

## Bestiário automático

Em **Hunt**, selecione **Por Bestiário** e clique em **Ativar Por Bestiário**. O manager começa na fase atual e percorre as fases do episódio, medindo a quantidade de abates por espécie e a duração de cada passagem. Ao atingir a quantidade configurada naquela fase, segue para a próxima fase pendente. Se o usuário mudar de fase ou reiniciar o manager, o progresso é reconciliado com a fase atual.

Após duas mortes consecutivas na mesma fase, o manager repete uma fase já vencida no episódio. Se houver várias, escolhe a que rende mais abates úteis por segundo para as espécies pendentes.

Se as duas mortes ocorrerem na primeira fase de um episódio sem clears, o manager visita as fases permitidas do episódio anterior e lê o XP/min nos status ao entrar. O painel mostra os valores coletados. O manager fica na fase com maior XP/min por duas horas e volta à primeira fase do episódio seguinte. A comparação e o horário da nova tentativa ficam salvos por conta.

Configure **Últimas passagens por fase para média** entre 1 e 20. O padrão é 2. Mesmo após a análise inicial, cada passagem completa atualiza a média de duração e de abates da fase. Ao atingir o limite, a passagem mais recente substitui a mais antiga. Passagens iniciadas antes da conexão são descartadas da média. Após medir as fases comuns, o manager estima uma rota para atingir a marca final de todas as espécies pendentes usando os abates por passagem e a duração média. A solução contínua é arredondada para clears inteiros e recalculada conforme os abates reais. O painel mostra a rota e o tempo estimado. A última fase do episódio fica reservada ao boss e só é acessada após completar o bestiário. Ao desativar a função, o avanço automático permanece desligado.

## Coleta de eventos

Ative **Coletar Stream Chest** para coletar o baú da live quando aparecer. O manager consulta o estado do baú a cada segundo e usa o mesmo comando do botão do jogo, independentemente da posição na tela. O cartão mostra coletas e pontos confirmados, e o terminal registra as ações.

Ative **Coletar eventos automaticamente** no cartão da conta para coletar os eventos disponíveis durante a fase. O manager verifica a cada segundo e usa a ação de coleta do próprio jogo. O cartão acumula coletas, moedas, pó, itens e duração de bônus por multiplicador a partir dos créditos confirmados. Os totais são salvos localmente.

## Legacy Board

Abra **Legacy Board** na conta e escolha um ou mais status em cada uma das quatro prioridades. Cada status pode ocupar uma prioridade. O cálculo maximiza a média da fração de cada bônus em relação ao seu máximo, começando pela prioridade 1. Os pontos restantes são distribuídos entre as casas acessíveis. Quando o cálculo atinge o limite de tempo, o manager identifica o resultado como sugestão.

As quatro prioridades são salvas automaticamente por conta a cada alteração, inclusive ao desmarcar o último status. O simulador usa os pontos ganhos da conta e mostra o bônus atual, o simulado e o máximo de cada status. Marque **Manter casas já acesas** para gastar apenas os pontos livres. Sem conexão, informe o total manualmente. O tabuleiro usa as regras atuais da sessão ou, offline, a [configuração pública do Rubini](https://rubini.live/jogo/dados/numeros.js?v=6b306583).

Os números indicam a ordem de ativação. Para executar o plano na conta conectada, clique em **Aplicar** e confira os valores e o saldo antes de confirmar. **Reset completo** apaga todas as casas. **Redistribuir por nós** tenta conservar as casas em comum e pode acender novas ligações antes de apagar as antigas. O jogo cobra por casa removida, independentemente dos pontos que ela devolve.

O manager confere novamente o preço, a sessão e o tabuleiro antes de enviar os comandos. A **Economia acumulada** soma por conta a diferença entre o preço do reset completo e o gold gasto nas redistribuições por nós concluídas. Se uma aplicação parar após alterações confirmadas, use **Continuar distribuição** na mesma aba para conferir o custo restante e retomar o destino original.

## Auto tier

Em **Configurar auto tier por personagem**, selecione o personagem e marque os espaços desejados. Ative **Auto tier** na conta. O manager verifica a peça equipada e usa uma cópia compatível não marcada pelo jogo como gasto sensível.

Fury e Auto tier compartilham uma leitura do jogo a cada 50 ms. Quando o jogo libera a evolução, a forja é acionada na própria página. Se houver uma operação de inventário em andamento, a forja aguarda sua conclusão.

Cada tentativa pode consumir moedas e pó mesmo em caso de falha. Após uma falha confirmada, o Auto tier tenta de novo enquanto houver cópias compatíveis até chegar ao tier 10. Se faltar saldo, aguarda moedas e pó suficientes e retoma automaticamente. **Liberar novas tentativas** permite reavaliar cópias bloqueadas após uma resposta incerta. As cópias compatíveis com os espaços selecionados são preservadas da venda e do desmanche enquanto o auto tier estiver ativo.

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


# Rubini Live Manager

Aplicativo desktop local para Windows. O manager usa o protocolo DevTools do Chrome, Edge ou Chrome Test para ler a página do jogo e acionar Fury. Não requer extensão, código de vínculo ou servidor web.

## Executar

O instalador inclui o Chrome for Testing para Windows x64. Para executar pelo código-fonte, use Node.js 22 ou superior e execute `npm.cmd ci` e `npm.cmd start`. Na primeira execução ou ao gerar o instalador com `npm.cmd run dist`, o script `scripts/prepare-chrome-test.js` baixa a versão definida, confere o SHA-256 e extrai o navegador em `dist/chrome-win64`. Para abrir a primeira conta ao iniciar, use `npm.cmd start -- --open-first`.

No cartão da conta, clique em **Chrome Test** para selecionar o navegador incluído e abrir o jogo. Também é possível escolher o navegador na lista e usar **Abrir Chrome**, **Abrir Edge** ou **Abrir Chrome Test**. A escolha é salva por conta e o Chrome é o padrão.

Cada cadastro mantém um perfil por navegador em `data/profiles-chrome/<id>`, `data/profiles-edge/<id>` e `data/profiles-chrome-test/<id>`. Ao trocar, faça login no navegador escolhido se ele ainda não tiver uma sessão válida. O manager monitora o perfil selecionado e preserva o login do anterior.

O manager busca automaticamente, a cada 20 segundos, perfis dos três navegadores abertos com DevTools e páginas Rubini autenticadas. Use **Buscar sessões** para solicitar uma busca imediata. Perfis encontrados são associados pelo caminho e pelo nickname, sem copiar cookies ou credenciais. As sessões importadas ficam vinculadas ao navegador original. Se um cadastro importado for removido, ele não será recriado automaticamente.

O botão de abertura inicia o perfil da conta com depuração remota. Se o perfil já estiver aberto sem conexão, o manager pede autorização para fechar e reabrir somente esse perfil. A abertura é confirmada após verificar a conexão.

Se a Twitch recusar o login, use **Gerenciar conta → Login manual**. O navegador reabre o mesmo perfil sem depuração remota. Após entrar no Rubini, use o botão **Abrir** do navegador escolhido e confirme a reabertura para retomar as automações.

Para importar uma sessão externa, use um diretório de dados dedicado e habilite a depuração remota do navegador. Abrir o painel DevTools com F12 não habilita essa conexão. A busca considera apenas as páginas do Rubini.

## Hunt

O cartão da conta mostra a hunt atual e até três fases recomendadas por XP/min, moedas/min e bags/min. Cada posição representa um episódio diferente. A XP geral acompanha o herói com menor ganho. A XP individual e as moedas ganhas aparecem após 60 segundos de combate observado. As bags exigem também dois clears. O manager usa os últimos 15 minutos com a mesma formação, equipamentos, habilidades, velocidade e bônus. As amostras ficam no armazenamento local do navegador para reutilização após recarregar o jogo, quando esse armazenamento está disponível.

O tema Berserk acompanha o Berserk da conta selecionada e volta ao tema normal quando o multiplicador retorna a 1 ou a sessão desconecta.

O ranking usa as taxas do cálculo do jogo para a build e o Berserk atuais. As taxas do ranking não acompanham a variação das runs observadas. O resumo da hunt atual mostra as taxas medidas e a duração média entre clears consecutivos, em segundos. A margem do ranking começa em 15% e aumenta com o déficit de power e a previsão de derrota.

O ranking exclui fases cujo power recomendado supera o power do grupo em mais de 33%. A hunt automática utiliza o mesmo ranking.

O manager exibe a posição da fase dentro do episódio. Por exemplo, a fase 66 aparece como **Episódio 7 · Fase 6** quando há dez fases por episódio.

Na aba **Hunt**, selecione **Por EXP**, **Por Gold** ou **Por Bag** e clique em **Ativar** para o modo escolhido. O manager desliga o avanço automático do jogo, escolhe a fase com maior rendimento para o objetivo e repete a avaliação a cada minuto. A escolha fica salva por conta e a avaliação começa novamente ao abrir o manager. **Por Bestiário** usa a rota de abates descrita abaixo. Só um modo pode ficar ativo por conta. **Desativar hunt** encerra as trocas automáticas do manager.

## Compra de Bênçãos

Em **Hunt por XP** ou **Hunt por Gold**, marque **Fase mais alta liberada** ou **Fase mais alta vencida** para buscar a bag de melhoria com Sustain quando faltar uma bag para a garantia. A escolha é salva por conta. Sustain exige Knight, Druid e Sorcerer com 14 pontos cada. Após a melhoria e a conclusão das compras e da forja em andamento, o manager restaura Hunt Dano e volta à fase de origem.

Em **Automações**, Coruja, Trevo e Moinho têm controles independentes. Cada compra acrescenta uma hora, até o limite de quatro horas. Após um clear com Sustain na fase escolhida, o manager compra as bênçãos ativadas e tenta os tiers disponíveis nos espaços selecionados. O clear também pode ser manual, com a Hunt desligada. Desmarcar a opção pausa a busca da bag e mantém a última fase escolhida para os gastos. O cartão mostra o tempo restante e o histórico registra os gastos.

## Reconexão em manutenção

Com **Reconexão automática** habilitada, o manager detecta páginas de manutenção ou erros de conexão do Rubini e tenta recarregá-las a cada cinco minutos. Se o jogo redirecionou para uma página de manutenção, o manager retorna à rota do jogo quando a página voltar. O monitor para de recarregar quando a página deixa de indicar manutenção.

A reconexão exige o navegador com DevTools disponível e o manager aberto. Se o site exigir novo login, faça login normalmente.

## Automação de bags

Em **Automações**, escolha **Vender** ou **Desmanchar** em **Ação do inventário**. A opção começa desativada e pede confirmação ao ativar.

Em **Regras do inventário**, escolha a ação e procure os itens pelo nome ou ID. **Não vender** e **Não desmanchar** protegem todas as cópias do item naquela ação. A grade selecionada protege também as superiores. A lista é salva automaticamente e pode ser copiada para a outra ação.

A limpeza automática só inclui itens de Tier 0, mesmo quando são recomendados ou cópias de peças equipadas. Itens com tier só podem ser vendidos ou desmanchados manualmente no jogo. De épico para cima, a limpeza preserva todas as peças com três slots abertos. Uma peça com dois slots só entra no lote se outra cópia de dois slots do mesmo modelo e de maior força estiver na bolsa. Empates são preservados. Para reservar uma cópia, trave-a no jogo ou inclua o modelo na lista de proteção. O jogo preserva itens únicos. Na hunt por melhoria, use peças travadas e sem tier. Repita o nome nos dois campos para manter a mesma peça equipada durante as mudanças de fase. Marque **Fase que dá mais gold** para reavaliar o farm a cada minuto. Com **A última liberada**, o destino da melhoria acompanha a fase mais alta disponível ao iniciar cada ciclo.

Configure **Abrir ao acumular** por conta. O valor inicial é 20 bags. Ao atingir o limite, o manager abre as bags disponíveis e processa os itens elegíveis em lotes. Também inicia a limpeza quando a bolsa alcança 50% da capacidade, mesmo com bags na fila.

## Bestiário automático

Em **Hunt**, selecione **Por Bestiário** e clique em **Ativar Por Bestiário**. O manager escolhe a fase liberada com mais espécies pendentes. Em caso de empate, mantém a fase atual se ela estiver entre as melhores. Caso contrário, escolhe a primeira delas. Ele mantém a escolha mesmo após reiniciar e só compara as fases dos monstros restantes quando conclui o bestiário de todas as espécies da fase escolhida. O painel mostra o destino e os monstros que faltam nessa fase. Se os monstros restantes estiverem em fases bloqueadas, o manager joga na última fase liberada para avançar.

Após duas mortes consecutivas na mesma fase, o manager repete uma fase já vencida no episódio. Se houver várias, escolhe a que rende mais abates úteis por segundo para as espécies pendentes.

Se as duas mortes ocorrerem na primeira fase de um episódio sem vitórias, o manager consulta o cálculo de XP/min do jogo para as fases permitidas do episódio anterior. O painel mostra os valores e o manager treina por duas horas na fase de maior XP/min antes de tentar novamente. A comparação e o horário da nova tentativa ficam salvos por conta.

A última fase do episódio fica reservada ao boss e só é acessada após completar o bestiário. Ao desativar a função, o avanço automático permanece desligado.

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

Cada tentativa pode consumir moedas e pó mesmo em caso de falha. Após uma falha confirmada, o Auto tier tenta de novo enquanto houver cópias compatíveis até chegar ao tier 10. Se faltar saldo, aguarda moedas e pó suficientes e retoma automaticamente. **Liberar novas tentativas** permite reavaliar cópias bloqueadas após uma resposta incerta. Para reservar cópias para o Auto tier, inclua o modelo na lista de proteção da ação de inventário.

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


# AnnA Health Monitor — Manual operacional v1.0
**Módulo v6.0.1 · coletor v1.4 · 23/12/2026**
Documento fonte dos 24 fluxos operacionais, sem dados de usuários reais.

## 01. Conhecendo o módulo e o ciclo completo
Entenda o que é monitorado e como a informação chega à equipe.

**Fluxo:** Portal AnnA One → Sondagens e painel → Avaliar a evidência → Tratar e revisar

**Alternativa:** Sem evidência atual: aguardar ou conferir a coleta.

1. Acesse o Portal AnnA One e entre com sua conta central. Selecione apenas a organização que lhe foi concedida.
2. O coletor executa verificações de acesso, de leitura de diagnóstico e de contratos públicos. Os resultados ficam registrados em histórico protegido.
3. Interprete a amostra no painel: uma falha de acesso é uma observação, não prova de indisponibilidade integral do módulo.
4. Se uma falha for recorrente e o acompanhamento estiver autorizado, encaminhe ocorrência ao Connect, vincule um chamado existente e acompanhe a resolução.

**Atenção:** Não existe cadastro paralelo de usuário nem abertura automática de chamados nesta versão. A disponibilidade real de equipamentos e usuários depende de teste institucional.

## 02. Acesso pelo Portal e sessão central
Da autenticação à entrada no módulo, sem login separado.

**Fluxo:** Abrir Portal → Login central → Autorização → Painel do módulo

**Alternativa:** Acesso negado: solicitar liberação no Portal.

1. Acesse https://annaone.com.br/app/login-neon.html. Use a conta já cadastrada no Portal; recuperação e cadastro também são feitos no Portal.
2. No Hub, escolha AnnA Health Monitor. A apresentação pública não concede acesso ao painel.
3. A sessão é validada centralmente em cada consulta protegida. Se o acesso não estiver liberado, retorne ao Portal e procure o responsável institucional.
4. Clique em Sair para encerrar a sessão; para trocar organização, use o seletor no cabeçalho, sem criar outra conta.

**Atenção:** Não compartilhe senhas, chaves de API, capturas de tokens ou contas Master. O módulo nunca deve pedir uma senha própria.

## 03. Perfis, organizações e segregação
Saiba o que cada função pode visualizar ou configurar.

**Fluxo:** Sessão validada → Vínculos centrais → Selecionar organização → Exibir só concedido

**Alternativa:** Sem vínculo: não exibir dados de terceiros.

1. Master: visão global, métricas técnicas, telão, políticas de alertas, decisões de liberação, integração de incidentes e auditoria.
2. Administrador institucional e gestor: consultam saúde institucional liberada; podem acompanhar/pausar sondagens concedidas. Gestor também pode encaminhar incidente autorizado.
3. Técnico: pode cadastrar/editar monitor próprio conforme seu papel. Professor e demais perfis autorizados: consulta, sem gestão global. Arquivamento é Master, administrador ou gestor.
4. O vínculo de chamados do Service Desk exige Master ou administrador institucional e autorização confirmada pelo Service Desk. Selecionar outra organização não concede acesso a dados dela.

**Atenção:** O perfil efetivo é o retornado pelo Portal. A interface pode ocultar botões, mas o servidor também verifica a permissão.

## 04. Visão Geral e atualização
Acompanhe os indicadores operacionais com contexto.

**Fluxo:** Abrir Visão Geral → Consultar resumo → Filtrar serviços → Verificar amostras

**Alternativa:** Dado antigo ou ausente: não declarar falha.

1. Master: abra Visão Geral no menu. Os cartões mostram serviços registrados, acessíveis/saudáveis, falhas recentes e dados desatualizados.
2. Use Atualizar, Busca, Estado e Categoria. A consulta lê resultados existentes; não dispara nova coleta.
3. Leia a hora da última coleta, o estado e a latência do serviço. O panorama mostra até 12 amostras por serviço, da mais antiga à mais recente.
4. Um dado com mais de 60 minutos fica desatualizado na visão operacional. Compare o histórico e, se necessário, abra o próprio módulo para confirmar o impacto.

**Atenção:** O painel não representa SLA nem monitoramento em tempo real. Uma página acessível não prova autenticação ou operação interna.

## 05. Indicadores públicos do Portal
Interprete o resumo sanitizado sem acesso administrativo.

**Fluxo:** Abrir página inicial → Expandir status → Ler hora e estado → Consultar módulo

**Alternativa:** Desatualizado: esperar nova verificação.

1. Na página institucional annaone.com.br, expanda AnnA Health Monitor — consultar status dos serviços.
2. Os nove cartões públicos apresentam apenas nome, estado e data/hora da última amostra em Brasília. Dados técnicos internos não são exibidos.
3. OK e Falha referem-se à última amostra válida. Se ela estiver antiga, o estado fica Desatualizado; se não houver data confiável, Sem dados.
4. A página reavalia o tempo de validade enquanto aberta. O resumo é atualizado por consulta, não pela execução de uma nova sondagem.

**Atenção:** Não interprete um cartão antigo, vazio, ou uma única falha como queda de todo o ecossistema.

## 06. Coleta automática e preservação de dados
Compreenda o novo agendador Supabase Cron e as condições de execução.

**Fluxo:** Cron a cada 15 min → Amostras >45 min? → Executar 28 sondagens → Gravar e resumir

**Alternativa:** Frescas: não dispara novo lote.

1. O cron existente verifica :10, :25, :40 e :55 de cada hora. Se todos os 28 serviços têm amostra recente (até 45 minutos), pula a coleta.
2. Quando há serviço ausente ou antigo, agenda a função de coleta com código de uso único e prazo curto. Não recebe URLs próprias nem credenciais do usuário.
3. Executa 29 componentes de diagnóstico consolidados em 28 serviços; valida o lote inteiro antes de gravar histórico e nove resumos públicos na mesma transação.
4. O histórico é acumulado, não apagado. O resumo público não pode retroceder para uma amostra mais antiga. Uma coleta manual completa concorrente pode dispensar o lote automático.

**Atenção:** A primeira execução automática confirmada ocorreu em 23/12/2026 às 19h55 BRT, em 16 segundos. A continuidade da cadência terá conferência agendada.

## 07. Relatórios completos e processamento
Diferencie a coleta automática das métricas completas diárias.

**Fluxo:** Serviços e infraestrutura → Cron: sondagens → GitHub: rotina completa → Analisar atualização

**Alternativa:** Falha de relatório: conferir execução GitHub.

1. No perfil Master, abra Serviços e infraestrutura e a área Prevenção e processamento.
2. O cartão Coleta automática · Supabase Cron mostra última execução, estado e quantidade de verificações positivas. Se não houver execução, não inventa resultados.
3. O cartão Relatórios e execuções GitHub inclui métricas da rotina completa: Storage, Resend, bancos, processamento, histórico e painel HTML privado.
4. A rotina completa permanece agendada no GitHub às 01h47 BRT. O Master técnico pode disparar o workflow full quando necessário, sem simular dados de usuários.

**Atenção:** A execução completa manual #623 encerrou com sucesso em 23/12/2026. A execução diária automática subsequente ainda será verificada; GitHub pode atrasar.

## 08. Histórico, filtros e exportação CSV
Trabalhe com o histórico exato de períodos e amostras.

**Fluxo:** Serviços e infraestrutura → Escolher 24h/7d/30d → Ver contagens → Exportar CSV

**Alternativa:** Sem amostra: mostrar ausência, não zero falso de falha.

1. Abra Serviços e infraestrutura e selecione 24 horas, 7 dias ou 30 dias.
2. As contagens de verificações, saudáveis e falhas são calculadas para todo o período armazenado; médias de latência e início/fim são exibidas por serviço.
3. Exportar resumo CSV gera a síntese exata. Exportar amostras (até 3.000) é a lista detalhada limitada, não a totalidade se houver mais linhas.
4. Use CSV com Excel/LibreOffice. As datas aparecem em padrão brasileiro; compare período e fonte antes de elaborar conclusão.

**Atenção:** O relatório antigo v5.2 segue disponível para compatibilidade, mas tem limite de amostras e cobertura diferente. Prefira a visão atual.

## 09. Gestão à Vista e telões
Configure o painel de acompanhamento visual protegido.

**Fluxo:** Master no Portal → Gestão à Vista → Configurar telão → Exibir e acompanhar

**Alternativa:** Não Master: acesso negado.

1. Use o botão Gestão à Vista na Visão Geral ou a entrada indicada na apresentação institucional.
2. Confirme a identidade Master; a tela não deve ser compartilhada publicamente, pois inclui métricas técnicas.
3. Escolha os indicadores e o layout compatível com a sala de T.I. O estado visual é vinculado à sessão do usuário, não a credenciais de outra pessoa.
4. Em uma TV ou monitor, abra o endereço autorizado no navegador e ajuste resolução e tamanho. Observe os indicadores e a data da coleta.

**Atenção:** A experiência com telas físicas e diferentes televisores ainda depende de homologação local. Não confundir telão com AnnA Display ou com monitor público.

## 10. Alertas e política Master
Configure a avaliação por serviço, sem alterar a coleta.

**Fluxo:** Alertas e prevenção → Escolher serviço → Configurar política → Salvar e auditar

**Alternativa:** Conflito de revisão: recarregar antes de salvar.

1. No painel Master, abra Alertas e prevenção e use Configurar para um serviço.
2. Defina avaliação ativa/pausada, número de observações consecutivas (2 a 5), validade/intervalo máximo (60 a 720 minutos) e limite de lentidão (500 a 60.000 ms).
3. A política padrão é 2 amostras, 180 min e 5.000 ms. A validade operacional pública de 60 minutos é separada da política particular de alertas.
4. Salve; o histórico mostra data, política anterior e nova, revisão e responsável. A pausa não desliga o coletor nem altera e-mails existentes.

**Atenção:** As avaliações globais são exclusivas do Master. Não altere os limites para ocultar um problema real; documente o motivo operacional.

## 11. Falha, lentidão e atraso de coleta
Trate eventos de forma proporcional à evidência.

**Fluxo:** Nova amostra → Recorrência? → Classificar estado → Conferir serviço

**Alternativa:** Isolada: em observação; antiga: coleta atrasada.

1. Uma falha isolada aparece em observação. Duas ou mais amostras consecutivas dentro do intervalo configurado permitem classificar recorrência.
2. Lentidão isolada e lentidão recorrente são distintas de falha. O limite de latência é da política Master, não uma promessa de desempenho.
3. Dados antigos ou ausentes não são falhas confirmadas. Verifique o cartão Cron, o horário de coleta e o serviço real antes de abrir ocorrência.
4. Uma retomada saudável encerra o estado atual da avaliação, mas não encerra automaticamente uma ocorrência do Connect nem modifica chamado.

**Atenção:** Exemplo real de 23/12: a página Flow apresentou 503 na amostra, mas depois página e API retornaram 200. O erro anterior deve permanecer no histórico.

## 12. Prevenção e notificações existentes
Diferencie avaliação interna, fila preventiva e entrega de e-mail.

**Fluxo:** Coleta publicada → Evento/transição? → Registrar evidência → Notificar conforme regra

**Alternativa:** Sem transição: nenhuma notificação extra.

1. Os alertas globais novos são estados internos calculados pelas políticas no painel Master, para 28 serviços; não habilitam destinatários novos.
2. O fluxo legado de e-mail administrativo mantém o contrato existente para AnnA One e Projetos Escolares. Uma transição real de falha/recuperação pode acionar a função já configurada.
3. A observação preventiva registra eventos de lentidão/recuperação na fila existente, sem envio automático de e-mails preventivos. Verifique estado e modo antes de interpretar.
4. Em Serviços e infraestrutura, consulte Eventos recentes, Resend e Prevenção e processamento. Estado aceito pelo provedor não significa entrega confirmada.

**Atenção:** Não dispare testes de envio preventivo em produção sem autorização específica. A simulação do módulo não criou destinatários novos.

## 13. Infraestrutura, banco e armazenamento
Leia métricas agregadas e evite confundir lacunas com indisponibilidade.

**Fluxo:** Serviços e infraestrutura → Banco e Storage → Resend e processamento → Conferir datas

**Alternativa:** Métrica antiga: verificar rotina completa.

1. Master: abra Serviços e infraestrutura. Veja métricas de banco como tamanho, tabelas públicas e registros estimados.
2. Em Storage, consulte dados agregados de buckets e objetos. Não é uma ferramenta de navegação nos arquivos institucionais.
3. Em Resend, confira enviados, entregues, falhas e rejeições por janela disponível, sem presumir que toda mensagem foi lida.
4. Os relatórios são agregados e dependem da rotina completa do GitHub; compare carimbos de data/hora e diferencie-os das sondagens frequentes.

**Atenção:** Não usaremos essas telas para excluir arquivos, alterar a base de dados ou enviar e-mails de teste sem necessidade.

## 14. Saúde institucional: liberar e revogar
Master controla o catálogo fechado de 15 sondagens públicas.

**Fluxo:** Selecionar organização → Saúde institucional → Liberar sondagem → Acompanhar / revogar

**Alternativa:** Sem organização autorizada: parar.

1. No cabeçalho, escolha a organização; abra Saúde institucional. O Master vê as 15 sondagens públicas que podem ser liberadas.
2. Clique em Liberar ao lado do serviço para aquela organização. A liberação começa pausada; não concede acesso ao módulo de origem.
3. Clique em Acompanhar apenas se a instituição deseja monitorar a sondagem. Pausar mantém o vínculo; Revogar encerra a concessão e esconde as amostras.
4. A tabela de histórico da organização registra ação, data e responsável. Confira o nome selecionado antes de alterar.

**Atenção:** Nenhuma organização recebeu concessões automáticas na publicação. O Master pode escolher os itens, e as demais organizações permanecem independentes.

## 15. Saúde institucional: acompanhamento
Gestor ou administrador usa os recursos concedidos pelo Master.

**Fluxo:** Portal autorizado → Escolher organização → Acompanhar ou pausar → Consultar resultado

**Alternativa:** Serviço não liberado: não aparece para o usuário.

1. Abra Saúde institucional. O catálogo apresentado a um perfil institucional contém apenas as sondagens concedidas, sem métricas técnicas globais.
2. Se possuir perfil administrador ou gestor, use Acompanhar para ativar a avaliação daquele serviço e Pausar para interromper sua visualização.
3. Use filtros Todos, Em acompanhamento, Requer atenção, Pausados e busca por nome. Verifique a data da última medição.
4. Os estados representam acesso à página pública. As sondagens são compartilhadas pelo coletor AnnA One, não são testes de rede ou comportamento interno da instituição.

**Atenção:** Professor/técnico autorizado visualiza o que foi concedido, sem liberar/revogar a política Master nem cadastrar sondagem ativa arbitrária.

## 16. Monitores cadastrados e dashboards
Cadastre referências institucionais sem abrir sondagens externas.

**Fluxo:** Meus monitores → Novo monitor → Salvar referência → Editar / arquivar

**Alternativa:** URL inválida ou sem permissão: rejeitar.

1. Escolha a organização autorizada e abra Meus monitores. Use Novo monitor, informe nome e URL HTTPS válida, sem credenciais.
2. Os endereços personalizados são cadastrais nesta versão: não realizam sondagens automáticas. Não confundir com os 15 serviços fechados fornecidos pelo coletor.
3. Use Editar para ajustar nome/endereço. Arquivar é permitido conforme papel, sem apagar o histórico. Não cadastre endereços de rede privada, segredos ou links de recuperação.
4. Meus dashboards permite organizar a prévia de layout/widget por instituição. Indicadores sem fonte efetiva são marcados como prévia, não dados reais.

**Atenção:** Monitoramento de servidores privados exige agente local ou contrato próprio aprovado, acesso limitado e teste físico.

## 17. Autorizar integração de incidentes
Habilitação explícita do fluxo Health Monitor → Connect → Service Desk.

**Fluxo:** Master seleciona unidade → Saúde institucional → Autorizar integração → Registrar decisão

**Alternativa:** Desativado: encaminhamento e vínculo bloqueados.

1. Abra Saúde institucional na organização escolhida. Em Incidentes e chamados, confira o estado de autorização.
2. O Master pode clicar Autorizar integração ou Desativar integração. A política inicia desativada por organização; não libera automaticamente sondagens nem módulos externos.
3. Administrador/gestor poderá encaminhar falha recorrente apenas dentro do acompanhamento já liberado. O vínculo Service Desk exige autenticação e acesso próprio no módulo destino.
4. Desativar impede novas operações, mas não exclui ocorrências ou vínculos anteriores. O servidor controla revisão concorrente e o histórico.

**Atenção:** Esta autorização não cria tickets no Service Desk, não envia e-mail adicional nem ativa a instituição em outros módulos.

## 18. Encaminhar uma falha ao Connect
Registre uma ocorrência verificável sem duplicar a mesma falha.

**Fluxo:** Falha recorrente → Conferir autorização → Encaminhar incidente → Ocorrência Connect

**Alternativa:** Sem recorrência ou permissão: não encaminhar.

1. Em Saúde institucional, confirme que a sondagem está em acompanhamento e a falha é recorrente. Uma falha isolada, dado ausente ou antigo não é elegível.
2. Com integração autorizada, Master, administrador ou gestor pode selecionar Encaminhar incidente no item correspondente.
3. O sistema revalida as amostras reais, registra evento e ocorrência Connect atomicamente, com organização, fonte e horário. Não copia logs privados ou credenciais.
4. Repetir a ação na mesma falha retorna a ocorrência existente; não gera outra. Abra AnnA Connect para acompanhar o caso.

**Atenção:** Não é necessário gerar chamados artificiais para testar. A simulação de aceite usou duas organizações e dados fictícios fora da produção.

## 19. Tratar ocorrência no Connect
Conduza a ocorrência sem alterar a coleta do Health Monitor.

**Fluxo:** Abrir Connect → Em atendimento → Investigar e resolver → Registrar evidência

**Alternativa:** Persistiu: manter em atendimento ou reabrir.

1. Na seção Incidentes e chamados, consulte o número da ocorrência. Acesse AnnA Connect pelo link ou Hub.
2. Da governança autorizada do Connect, acompanhe o evento de origem e marque Em atendimento quando a análise começar.
3. Investigue o problema no módulo de origem, registre evidências e justificativa de resolução. Sem acesso operacional ao Connect, procure o Master responsável.
4. Quando resolvido, o Connect mantém seu histórico. O Health Monitor reflete o status consultado do Connect, sem encerrar automaticamente o chamado do Service Desk.

**Atenção:** O estado saudável da sondagem não substitui a resolução humana. Reabrir ou resolver no Connect precisa respeitar o fluxo do módulo e a autorização.

## 20. Vincular chamado do Service Desk
Relacione um chamado real e previamente registrado à ocorrência.

**Fluxo:** Ocorrência aberta → Abrir Service Desk → Selecionar chamado → Verificar e vincular

**Alternativa:** Sem vínculo no Service Desk: não salvar.

1. Se for preciso atendimento técnico, abra AnnA Service Desk pelo Hub e registre o chamado usando a organização correta e o processo normal.
2. Volte a Saúde institucional no Health Monitor; no incidente, Master ou administrador autorizado pode selecionar Selecionar chamado.
3. O Health Monitor consulta somente os chamados existentes da organização via contrato de leitura, revalida o ID exato e o vínculo institucional antes de gravar a associação.
4. Clique Vincular chamado. Um incidente só pode ter um chamado; o mesmo chamado não pode ser associado duas vezes à organização. Reenvio do mesmo vínculo não duplica.

**Atenção:** Não há abertura, fechamento ou alteração automática de chamados nem novo envio de e-mail. Não tente vincular chamado de outra organização. Perfis não Master não recebem o identificador na projeção Health Monitor.

## 21. Recuperação, nova falha e encerramento
Entenda quando uma nova ocorrência pode ser aberta.

**Fluxo:** Ocorrência ativa → Serviço recuperou? → Resolver no Connect → Nova falha recorrente?

**Alternativa:** Sem recuperação real: reutilizar a ocorrência.

1. Ao identificar amostra saudável, confirme se o atendimento também resolveu a causa. Resolva o incidente no Connect somente conforme evidência e procedimento.
2. Se não houve observação saudável entre a primeira falha e a nova tentativa, o sistema reutiliza a ocorrência anterior, inclusive depois de resolvida.
3. Se houver recuperação comprovada seguida de nova falha recorrente, pode ser criada uma nova ocorrência autorizada.
4. A associação do chamado anterior permanece intacta. Se necessário, crie novo chamado no Service Desk pelo processo regular.

**Atenção:** Não feche chamados só por uma sondagem de página. A resolução do problema institucional deve ser validada pelo responsável.

## 22. Auditoria, segurança e conservação
Consulte trilhas e preserve a separação entre ambientes.

**Fluxo:** Master / autorizado → Consultar histórico → Confrontar evidências → Registrar decisão

**Alternativa:** Acesso negado: não tentar contornar.

1. A área Auditoria e Segurança consulta o serviço central somente com perfil Master. Os filtros permitem buscar instituição e ação conforme autorização.
2. As alterações de políticas Master, liberações institucionais e encaminhamentos têm autoria, data e revisão ou identificador auditável. Os históricos preservam a decisão anterior.
3. O coletor automático usa código de uso único, sem expor chave administrativa ou identificador interno de rede. Somente métricas projetadas saem da API.
4. Para recuperação técnica, mantenha o repositório versionado e as migrações; não restaure ou apague um banco real sem plano e autorização. Incidentes de teste devem ficar em ambiente separado.

**Atenção:** Ao compartilhar um relatório, limite o público aos dados sanitizados e autorizados. Não compartilhe dados técnicos privados, senhas ou conteúdo de diagnóstico.

## 23. Tratamento de pendências e aceite institucional
Execute uma validação controlada antes de ativar novos recursos.

**Fluxo:** Preparar cenário → Testar papéis e fluxo → Comparar resultado → Registrar aceite

**Alternativa:** Falhou: corrigir e repetir no ambiente de teste.

1. Master e administrador devem testar seleção de organização, perfis, liberação de sondagem, pausa, revogação e retorno após login central.
2. Em ambiente fictício, testem falha isolada, recorrência, atraso, recuperação e solicitação repetida. Confiram que outra instituição não recebe dados nem chamados.
3. Também verifiquem Gestão à Vista em TV/monitor real, exportação CSV e autorização do Service Desk. Não usem dados de alunos nem chamados de clientes como teste artificial.
4. Registrem aprovação, data, responsável e evidências. A conferência automática de continuidade e da rotina completa diária permanece acompanhada separadamente.

**Atenção:** Aceite técnico isolado não é aceite institucional. A solução está publicada; nenhuma organização foi liberada automaticamente.

## 24. Roteiro técnico de diagnóstico
Resolva problemas comuns sem comprometer a produção.

**Fluxo:** Sintoma observado → Última coleta? → Conferir Cron/GitHub → Escalonar com evidência

**Alternativa:** Amostra antiga: priorizar o agendador.

1. Se todos os cartões ficarem desatualizados, veja Coleta automática · Supabase Cron. A ausência de nova coleta não indica necessariamente falha dos serviços.
2. Se só um módulo falhar, compare a página e a API de saúde (quando existente), a hora e o histórico. Não repita indiscriminadamente os acessos.
3. Se a rotina completa diária estiver atrasada, confira GitHub Actions, health.yml, a execução e etapas com erro. A coleta automática continua independente.
4. Se a sessão não autorizar acesso, use o Portal para conferir liberação. Para falha persistente, informe organização, serviço, hora e estado sem credenciais.

**Atenção:** Não mude o agendamento, as políticas ou os dados reais apenas para mascarar um aviso. Encaminhe ao responsável técnico.

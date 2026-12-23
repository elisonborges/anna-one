# AnnA Service Desk — Manual operacional v0.20.0
23/12/2026 · AnnA One — Tecnologia e educação juntas

O documento consolida as etapas v0.13–v0.20, sem substituir os documentos diretores. Consulte a homologação e as pendências reais ao final.

## 01. Visão geral e mapa do módulo
O Service Desk centraliza solicitações, o trabalho dos técnicos e a gestão institucional. O acesso e os vínculos vêm do Portal; o atendimento é independente das integrações opcionais.

Fluxo: Portal AnnA One → Identidade e permissão → Organização / unidade → Abertura e protocolo → Fila e solução → Histórico e relatórios

### Como executar
1. Entre pelo Portal AnnA One, acesse o Hub e escolha AnnA Service Desk quando liberado.
2. Selecione a organização e unidade que correspondem ao serviço. O perfil exibido é específico à unidade.
3. Solicitantes registram e acompanham seus chamados; técnicos tratam a fila; gestores e Master administram o escopo autorizado.
4. O atendimento pode usar catálogo, SLA, roteamento, evidências, ativos e cobertura contratual quando disponibilizados.

### Regras e cuidados
- A disponibilidade pública do módulo não concede acesso automático. O piloto com usuários institucionais ainda deve ser autorizado.
- A demonstração usa dados fictícios e não executa operações no banco real.

## 02. Login, cadastro e recuperação de acesso
Não existe cadastro, senha independente nem recuperação local no Service Desk. A identidade central é a única entrada válida.

Fluxo: Portal: cadastro / login → E-mail verificado → Vínculos ativos → Liberação do módulo → Token central validado → Sessão de atendimento

### Como executar
1. Abra https://annaone.com.br/app/ e autentique-se ou use o cadastro/recuperação no Portal.
2. Se o acesso foi concedido, entre pelo Hub ou pelo endereço https://annaone.com.br/service-desk/.
3. O servidor valida a identidade e a autorização do Portal, cria uma sessão curta e apresenta as unidades permitidas.
4. Em caso de expiração ou revogação, volte ao Portal. O botão Sair encerra a sessão local do módulo.

### Regras e cuidados
- Não compartilhe tokens, senhas ou códigos de verificação. O acesso precisa de concessão central e vínculo operacional.
- Sessões locais antigas não substituem a autorização central.

## 03. Master, cadastro institucional e concessões
O Master tem visão global, vincula instituições já cadastradas e controla quem pode entrar. A gestão não cria uma segunda identidade nem concede acesso comercial.

Fluxo: Portal: instituição → Master vincula unidade → Disponibilidade do módulo → Concessão institucional → Concessão individual → Usuário autorizado

### Como executar
1. No Portal, confirme a instituição e sua hierarquia; matriz e filial são distintas.
2. No módulo, em Empresas clientes · Master, vincule explicitamente a instituição central. A matriz gera uma organização operacional; a filial gera unidade da mesma organização.
3. No Portal Master, libere o módulo à instituição e individualmente ao usuário. A filial exige o vínculo adequado à matriz.
4. Revogue quando necessário. A revogação bloqueia acesso sem apagar chamados, evidências ou histórico.

### Regras e cuidados
- Não vincule a instituições reais os registros fictícios históricos. Não crie permissões reais apenas para teste.
- Master em Todas as organizações consulta o histórico; para operar deve selecionar uma unidade vinculada.

## 04. Perfis e seletor de organização
O papel depende da organização selecionada no momento, não do perfil mais elevado em outra instituição.

Fluxo: Conta central → Unidades autorizadas → Selecionar unidade → Resolver perfil local → Validar cada operação → Trocar ou sair

### Como executar
1. Master: consulta global e configuração por unidade; não opera chamados em modo global.
2. Administrador institucional da matriz: gestor; administrador de filial/coordenador mapeados para supervisão. Apenas Master/administrador central exato configuram opções administrativas.
3. Técnico: consulta fila da unidade, assume chamados disponíveis e trabalha nos atribuídos; gestor/supervisor gerenciam equipe operacional.
4. Solicitante: registra e consulta seus próprios chamados. Seleção de outra unidade altera imediatamente funções exibidas.

### Regras e cuidados
- Um mesmo usuário pode ter papéis distintos em unidades diferentes.
- A API não depende apenas dos botões: valida organização, perfil e concessão a cada solicitação.

## 05. Catálogo de serviços e metas SLA
A administração configura os serviços que o solicitante pode escolher. SLA é o prazo de primeira resposta e de solução, em minutos corridos (24 horas por dia).

Fluxo: Selecionar unidade → Catálogo e SLA → Criar ou editar serviço → Metas por prioridade → Ativar / desativar → Salvar e auditar

### Como executar
1. Abra Catálogo e SLA com Master ou administrador institucional autorizado. Escolha um serviço ou crie código e nome próprios.
2. Configure metas opcionais para prioridade baixa, normal e alta. A solução não deve vencer antes da primeira resposta.
3. Ative o serviço para novas solicitações; desativação remove da escolha futura, sem apagar histórico.
4. A meta é registrada no momento da abertura. Alterações posteriores de catálogo/prioridade não recalculam os prazos existentes.

### Regras e cuidados
- Sem configuração, aparece Sem meta. Não confunda pendência com pausa de SLA: o prazo não para automaticamente.
- Reabertura mantém o prazo original; limites administrativos não são concedidos a supervisor genérico.

## 06. Abertura de chamado e confirmação
O solicitante descreve um problema, seleciona o serviço e recebe um protocolo único.

Fluxo: Chamados → Novo chamado → Unidade e serviço → Assunto / descrição / prioridade → Registrar → Protocolo e confirmação

### Como executar
1. Entre na unidade correta e escolha Novo chamado. Selecione o serviço ativo, escreva assunto claro e descrição objetiva.
2. Indique prioridade adequada; confira a previsão de SLA e envie. O servidor deriva o nome do serviço do catálogo oficial.
3. Guarde ou copie o protocolo; confira a indicação de distribuição e eventual confirmação por e-mail.
4. Se a conexão falhar, reenvie com os mesmos dados: a chave de tentativa recupera o protocolo anterior sem repetir registro, roteamento ou e-mail.

### Regras e cuidados
- Em reenvio, mantenha os mesmos dados. Uma alteração material representa outra solicitação; não tente forçar a chave anterior.
- Não envie senhas, segredos, documentos pessoais ou informações desnecessárias na descrição. Confirmação de e-mail depende da configuração e entrega real.

## 07. Acompanhamento do solicitante
O solicitante acompanha os registros autorizados e o estado do próprio atendimento.

Fluxo: Chamados → Navegar páginas → Selecionar protocolo → Detalhes e SLA → Notificações próprias → Encerramento acompanhado

### Como executar
1. Use Anterior/Próxima para percorrer a lista; abra o protocolo para ver descrição, situação, prioridade e metas.
2. Acompanhe a caixa de notificações e marque avisos como lidos quando necessário.
3. Se evidências estiverem habilitadas e o chamado admitir alteração, acrescente somente arquivos necessários ao suporte.
4. O encerramento técnico aparece na situação do chamado. Não há aceite formal do solicitante nesta versão.

### Regras e cuidados
- O solicitante não consulta observações internas nem tickets de terceiros.
- Solicitações resolvidas/fechadas não aceitam novos anexos sem reabertura autorizada.

## 08. Fila técnica, distribuição e atribuição
A fila mostra os chamados da unidade e permite filtrar todos, disponíveis ou meus atendimentos, situação, prioridade e SLA.

Fluxo: Painel Técnico → Filtros no servidor → Página de 50 → Assumir ou atribuir → Atender → Reconsultar fila

### Como executar
1. Abra Painel Técnico na unidade. Os filtros e a paginação são executados antes da consulta, incluindo chamados antigos.
2. Técnico assume atendimento disponível. Gestor/supervisor/Master selecionado podem atribuir ou reatribuir a técnico autorizado.
3. Distribuição automática opcional: por serviço, selecione até cinco técnicos e limite de 1–100 chamados ativos por técnico.
4. A regra escolhe menor carga ativa; se não houver capacidade ou autorização, o chamado fica na fila manual.

### Regras e cuidados
- A atribuição não é concedida por pertencer a outra unidade; o destinatário é verificado no Portal.
- Master global é somente consulta. Não há escalas de horário/feriado nesta versão.

## 09. Ciclo de atendimento e encerramento
O ciclo explícito preserva alterações e evita encerramento indevido. Situações: aberto, em atendimento, pendente, resolvido e fechado.

Fluxo: Aberto → Em atendimento → Pendente (opcional) → Resolvido → Fechado → Reabrir com justificativa

### Como executar
1. Ao assumir, a primeira resposta é registrada quando aplicável. Inicie atendimento ou registre pendência.
2. Durante execução, registre observações internas e ajuste prioridade quando permitido. Pendência pode retornar ao atendimento ou seguir à solução.
3. Para resolver, descreva a solução executada. O sistema registra o tempo de solução.
4. Gestor, supervisor autorizado ou Master na unidade fecham chamado resolvido; reabertura exige justificativa e preserva o histórico.

### Regras e cuidados
- A reabertura não zera prazo; uma mudança de prioridade não altera a meta congelada.
- As observações técnicas são internas e não são expostas automaticamente ao solicitante.

## 10. Notificações e alertas de SLA
A caixa de avisos funciona dentro do módulo e respeita destinatário, unidade e papel atual.

Fluxo: Evento de chamado → Notificação pessoal → Consulta da caixa → SLA próximo / vencido → Marcar como lida → Histórico preservado

### Como executar
1. Abra Notificações para consultar criação, atribuição, situação e prioridade. Marque individualmente ou em lote.
2. Master/administrador central exato da unidade acessa Relatórios e configura Alertas de SLA e antecedência de 1 a 1.440 minutos.
3. Alertas se aplicam a gestores da unidade e técnicos atribuídos, quando houver meta e prazo não concluído; duplicações são impedidas.
4. A caixa consulta avisos enquanto a aba está visível. Desativar alertas impede novas gerações, sem apagar os anteriores.

### Regras e cuidados
- Não há aviso externo ou monitoramento com navegador fechado; o e-mail de confirmação é fluxo separado.
- Chamados legados sem meta não geram alerta de vencimento.

## 11. Evidências e proteção de arquivos
Evidências são opcionais e mantidas por chamado, com limites e controle de acesso por unidade.

Fluxo: Administrador habilita → Abrir protocolo → Selecionar arquivo → Validar formato e cota → Guardar evidência → Download protegido

### Como executar
1. Em Evidências e ativos, o administrador autorizado habilita anexos por unidade.
2. Inclua apenas PDF, PNG, JPEG ou WebP, até 2 MiB por arquivo e cinco por chamado. O limite é 20 MiB por unidade e 100 MiB no projeto.
3. Anexos idênticos retornam o vínculo existente. Download exige sessão e autorização atuais.
4. O sistema bloqueia upload inválido e conserva anexos antigos quando novos uploads são desativados.

### Regras e cuidados
- Não existe antivírus integrado: baixe somente arquivos confiáveis. Evite documentos sensíveis desnecessários.
- Técnico precisa estar atribuído ou possuir papel elevado para anexar; solicitante somente no próprio chamado.

## 12. Referência de ativos e integração Inventory
O cadastro de ativos permanece exclusivamente no Inventory. O Service Desk conserva referência operacional e histórico.

Fluxo: Habilitar recurso → Abrir chamado → Referência de patrimônio → Consultar Inventory → Validação exata da unidade → Vínculo verificado ou pendente

### Como executar
1. O administrador pode habilitar a referência a ativos independentemente dos anexos.
2. Registre referência de patrimônio como pendente quando o cadastro autoritativo não estiver disponível.
3. Quando o Inventory estiver publicado e sua permissão ativa, pesquise o ativo na unidade, confirme e vincule o identificador.
4. Se a consulta falhar, mantenha referência pendente, sem inventar validação. Alterações de vínculo são auditadas.

### Regras e cuidados
- Status verificado em produção depende da API e autorização central do Inventory. A integração foi simulada, não homologada com ativos reais.
- Não cria, altera ou exclui patrimônio no Inventory; não replica dados sensíveis do ativo.

## 13. Contratos, prestadores e AnnA Business
Business é fonte única dos contratos e prestadores. Service Desk registra cobertura operacional, sem alterar financeiro ou direitos.

Fluxo: Contrato vigente no Business → Consulta autorizada → Serviço da unidade → Vincular cobertura → Validar na abertura → Sem cobertura ou snapshot

### Como executar
1. Abra Contratos e prestadores como Master ou administrador institucional da unidade.
2. Selecione contrato assinado, vigente, ativo e compatível com serviço daquela instituição; confirme a associação ao catálogo.
3. Na abertura, o servidor verifica a cobertura. Se não existir ou estiver indisponível, atendimento segue manualmente.
4. Reverifique chamados abertos quando necessário. O sistema guarda identificação, prestador, revisão e vigência, mantendo histórico.

### Regras e cuidados
- Nenhum contrato real registrado foi encontrado no Business durante a homologação anterior; teste com contratos fictícios.
- Não cria faturas, pagamentos, licenças, usuários ou concessões. Integração reversa do Business permanece pendente.

## 14. Dashboard, gestão à vista e relatórios
Indicadores calculados no servidor sobre todos os chamados autorizados no filtro, não apenas a página visível.

Fluxo: Dashboard ou Relatórios → Período e filtros → Totais e indicadores → Navegar páginas → Exportar CSV → Analisar resultados

### Como executar
1. Dashboard: selecione visão geral, chamados abertos ou prioridade alta; escolha todo histórico, sete ou 30 dias.
2. Veja totais por situação, prioridade, categoria, SLA de resposta/solução e médias apenas de tempos efetivamente medidos.
3. Relatórios: selecione intervalo de abertura, situação e prioridade. Percorra páginas de 50 registros.
4. Exporte filtro com até 1.000 registros ou páginas individualmente, em CSV compatível com planilhas. Datas em padrão brasileiro e fuso de Fortaleza.

### Regras e cuidados
- O modo Monitoramento atualiza a cada minuto enquanto visível. Não exibe dados fora da autorização da conta.
- Sem dados de resposta ou solução medidos, a média aparece como traço; não há estimativa fictícia.

## 15. Segurança, continuidade e recuperação
Princípio de preservação: autorizações por Portal e unidade, migrações aditivas, histórico preservado e infraestrutura gratuita existente.

Fluxo: Identidade central → Autorização exata → Operação restrita → Registro de histórico → Revogação → Recuperação controlada

### Como executar
1. Em erro de sessão, entre novamente pelo Portal. Em falta de autorização, solicite ao administrador do Portal; não crie conta paralela.
2. Em erro de conexão na abertura, repita com os mesmos dados para recuperar o protocolo, sem duplicação; os demais erros são exibidos sem credenciais.
3. O banco protege tabelas novas com RLS e funções restritas; chaves de tentativas ficam associadas à conta e unidade.
4. Para atualizar ou recuperar infraestrutura, mantenha backup e migrações de código versionados. Nunca teste restauração sobre dados reais sem ambiente isolado e autorização.

### Regras e cuidados
- O backup/restore institucional do Service Desk ainda exige plano de execução e homologação própria; não há promessa de restauração integral já testada.
- Não confunda teste isolado com operação real. Não retire a credencial central legada sem prova de dependências e aprovação específica.

## 16. Homologação e próximas integrações
A versão reúne as etapas técnicas publicadas; aprovação de uso institucional e integrações de terceiros é etapa separada.

Fluxo: Simulação isolada → Publicação validada → Master consulta real → Piloto autorizado → Aceite operacional → Acompanhamento

### Como executar
1. Realizar piloto com instituição escolhida: Master vincula e libera, solicitante abre, técnico atende, gestor fecha, relatório confere e revogação bloqueia acesso.
2. Verificar e-mail de confirmação, anexos, uso em dispositivos reais e fluxo de recuperação em ambiente próprio.
3. Validar Inventory real quando publicado; conferir contratos concretos e integração reversa Business/Connect quando disponíveis.
4. O complemento de 29/11/2026 prevê eventos de falha de Display/Infra via Connect, por unidade, com deduplicação, diagnóstico mínimo e desligamento. Essa ingestão automática ainda não está liberada.

### Regras e cuidados
- Nenhum vínculo, concessão, contrato, ativo, e-mail institucional ou novo chamado real foi criado apenas para homologação.
- Diferenciar: escopo técnico concluído; piloto real e automação de incidentes via Connect/Display/Infra pendentes.

## 17. Complemento operacional v0.22.0 — comunicação e avaliação
Fluxo: Abertura → Encaminhamento / início → Pendência ou retomada → Solução → Encerramento → Avaliação do solicitante.

1. Master ou administrador institucional: em **Relatórios → Comunicação do chamado por e-mail**, marque Abertura, Condução e Finalização conforme a política da unidade selecionada. A abertura permanece ativa por padrão; as demais fases exigem configuração. A escolha não envia e-mails antigos.
2. Solicitante: registra o chamado e recebe o protocolo. O e-mail contém o acesso ao Portal central e não reproduz a descrição potencialmente sensível.
3. Técnico: no Painel Técnico, ao salvar situação Pendente ou Resolvido, informe a mensagem própria para o solicitante, separada da observação interna. Não inclua dados restritos na mensagem pública. As outras mudanças reais de status e encaminhamento geram aviso correspondente quando habilitado.
4. Gestor encerra o chamado; solicitante consulta **Chamados → protocolo → Acompanhamento do atendimento**, e avalia de 1 a 5. Uma avaliação por encerramento; uma reabertura conserva as avaliações anteriores.
5. Master/administrador acompanha registros recentes e média de satisfação em Relatórios. “Aceito pelo Resend” indica aceite do provedor, não entrega final. Em caso de indisponibilidade ou falta de autorização, o chamado segue salvo; não há reenvio automático que possa duplicar a comunicação.
6. O teste de remetente continua disponível em Identidade e Comunicação (Master), sem criar chamado. A cópia criptografada com duas chaves independentes foi testada em banco descartável na v0.21; a primeira cópia real ainda deve ser feita no HD/computador institucional.

### Complemento v0.22.1 — responder à equipe
No chamado ativo, em **Acompanhamento do atendimento**, o solicitante pode enviar informação complementar de até 2.000 caracteres. É exibida à equipe no Painel Técnico; o responsável atribuído recebe notificação interna. Não responda por e-mail ao remetente automático. O envio não altera o status por conta própria e as respostas anteriores são preservadas. Em caso de conexão interrompida, repita o mesmo texto na tela para recuperar a confirmação sem duplicar. Após a solução, aguarde encerramento e, então, avalie o atendimento.

## 18. Complemento v0.23.0 — protocolo simplificado
O número que o solicitante informa ou anota é o **protocolo do cliente**, como AO-26-000002 (organização, ano, sequência). O código longo anterior permanece válido e imutável, e pode ser consultado e copiado por perfis operacionais autorizados em **Código interno (técnico)**. Busque qualquer um dos números no campo Buscar protocolo dos Chamados ou Painel Técnico, ou pelo filtro dos Relatórios. O e-mail de cada etapa passa a exibir o protocolo curto. As exportações de perfis operacionais incluem a referência interna em coluna separada, sem alterar registros ou e-mails anteriores.

## 19. Complemento v0.24.0 — abrir atualização diretamente pelo e-mail
Clique em **Ver atualização do chamado** no e-mail. Com sessão vigente, a página abre situação, descrição e histórico público imediatamente; caso seja necessário entrar, o Portal AnnA One retorna ao mesmo chamado depois da autenticação. O protocolo não é uma credencial: o sistema continua verificando as permissões atuais e não revela chamados de terceiros. Para acrescentar informação ou avaliar, use **Abrir chamado no Service Desk**, que localiza o mesmo protocolo. As mensagens enviadas anteriormente mantêm seus links originais.

## 20. Complemento v0.25.0 — homologação e comunicação institucional
Na abertura, o Master ou administrador institucional autorizado pode marcar **Homologação**; a equipe não perde o histórico, mas os registros ficam fora dos indicadores reais. Os relatórios e o Painel Técnico incluem filtro de tipo. O envio opcional de teste destina-se somente ao próprio solicitante; não atribui técnicos ou cobertura comercial automaticamente. Para corrigir classificação, use o Painel Técnico, indique o motivo; o histórico é auditado.

Em Identidade e Comunicação, configure nome, logotipo, assinatura e contatos da organização. Novos e-mails usam esses campos e preservam o remetente oficial. Em Relatórios, Últimas comunicações diferencia aceite e confirmação efetiva de entrega. Reenvio manual somente quando elegível; atraso ou entrega confirmada não permitem repetir. Rejeição/supressão exige correção e verificação de um endereço diferente no Portal; reclamação não permite reenvio. O sistema não contorna bloqueios do provedor.

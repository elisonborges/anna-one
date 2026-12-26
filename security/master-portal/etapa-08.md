# AnnA Master e Portal — etapa 08: Central de diagnóstico
26/12/2026. Somente leitura. Não promove, concede, revoga, reenvia ou ativa.

## Operação
Abra o menu **Central de diagnóstico**, selecione a organização e consulte. As seis consultas centrais usam endpoints GET existentes, com identidade Portal, autorização Master antes e depois, escopo exato onde retornado, e descarte de respostas atrasadas. A tela não consulta automaticamente todas as organizações.
- Matriz: condição institucional, inconsistências nos indicadores, catálogo global versus retorno institucional. Condição institucional não significa autorização individual.
- Pessoas: resumo de vínculos profissionais, solicitações e convites profissionais com validade encerrada. Convites administrativos obtidos pela listagem global já existente e filtrados pela instituição antes de exibir exclusivamente contagens. Nenhum nome, e-mail de terceiros, segredo ou código de convite é apresentado no diagnóstico.
- Comercial: reconciliação da matriz com as origens da organização, sem presumir ausência quando o limite de 200 é atingido.
- Connect: acompanhamento e solicitações. Consulta expressa **Consultar fontes reais** reutiliza o controle nativo existente; estado indisponível não equivale a integração desligada. Uma integração desativada por decisão ou sem autorização não é por si só falha.
- Opcional **Conferir login**: consulta uma identidade informada explicitamente na organização selecionada, verifica condição central e evidencia contradições no retorno. Não prova acesso indevido realizado nem autorização operacional própria do módulo. A troca de instituição/login invalida resultados anteriores.
- Resumo por situação (a conferir, pendente, não confirmado, conferido), filtro, evidências e atalhos para as áreas responsáveis. As decisões permanecem nas áreas originais. Data/hora em padrão brasileiro.

## Proteção e limites
Falhas, respostas de outro escopo, ausência de campo obrigatório e indisponibilidade aparecem como não confirmadas, nunca como zero ou acesso concedido. Respostas comparadas são fotografias de consultas distintas: a indicação exige reconferência antes de uma ação. Sessões alteradas limpam o diagnóstico, além do bloqueio visual central existente. Revalidação antes e depois de cada consulta; nenhum novo endpoint, credencial, consulta direta a banco, envio ou migração.
Os contadores dizem respeito a linhas/achados retornados e não são totais absolutos de saúde de todos os serviços. O Health Monitor continua responsável por monitoramento geral; a Auditoria é a trilha de ações. A verificação de login deve ocorrer com contas autorizadas.

## Testes
Validação unitária de estados, escopo, recortes, ausência/erro, convites e contradições; navegador com dados sintéticos nas larguras 390/768/1024/1363/1600, filtros, estado real, conferência individual, respostas tardias, retornos de outra organização, perda de autorização e logout entre abas. Todas as chamadas de teste são GET interceptadas; não há escrita ou envio. Testes de publicação e regressão das áreas existentes.

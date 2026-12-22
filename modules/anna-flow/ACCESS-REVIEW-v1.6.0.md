# AnnA Flow v1.6.0 — complementação de acesso
- Central de acesso com atalhos individuais Master, administração institucional, produção, emissão, painel, dispositivos, recursos e demonstração.
- Login Master usa a identidade Neon do Portal, validada pelo Worker AnnA One em duas consultas autenticadas; sessão Flow HttpOnly de uma hora. Nenhuma conta nova, autorização presumida ou segredo de infraestrutura exposto. O endpoint anterior de Master continua compatível; a nova tela usa apenas a autoridade atual Neon.
- Links de retorno administrativo e acesso aos recursos corrigidos. A apresentação aponta para a central de acesso, com status de versão disponível. Os recursos institucionais continuam condicionados à autorização e ao aceite operacional.
- Não há alteração de tabelas, política de clientes, dados de fila, emissão, guichês ou lógica de atendimento. A versão funcional permanece 1.6.0; atualização de acesso/interface.
- Validação: regressões Node, testes de autorização Master com Worker simulado (negações e sessão), abas e links com navegador; sessão real Master depende da conta Portal do responsável.

# AnnA Business 1.2.0-dev.119-r10 — Ponto, Access e operações

- 27 operações transacionais com recibos idempotentes por empresa, ator e escopo; a autorização é revalidada em toda retentativa.
- Ponto administrativo: intervalos efetivamente concluídos, proteção de sobreposição e anulação sem exclusão.
- Access: autorização com vigência, revogação e conferência administrativa com data/hora; resultados recuperados são históricos e não substituem nova consulta.
- Operações: catálogo, ordens, atividades, eventos válidos, recursos, reservas, esforço e custos com histórico; apropriação de obrigação financeira existente e vínculo contratual sujeito às concessões do proprietário. Não efetua pagamentos nem altera contratos.
- Operações críticas exigem isolamento serializável. Novas validações no banco verificam cronologia, vigência e decisão, impedindo atalhos de estado.
- Layout compacto conforme AnnA One, com formulários responsivos e datas brasileiras.
- Não é REP ou controle físico de portas/catracas; não há biometria, rastreamento ou reconhecimento facial. Nenhum usuário/empresa liberado automaticamente.
- Migração aditiva 091, testes exclusivamente sintéticos. Próxima etapa: projetos, locações, frota e operações em campo.

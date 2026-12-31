# AnnA Auto 0.0.1 — AUTO-00/01
- Portal central Master apenas, organização AnnA One, sem criação de identidade paralela; unidades fictícias inativas por padrão, acesso público desligado.
- Cadastro de referências fictícias de cliente, frota/centro de custo e veículos por referência TESTE-0000, sem dados pessoais e sem duplicar cadastros comerciais reais.
- Agenda por box e veículo, sobreposição rejeitada sob bloqueio transacional, cancelamento e entrada preservam trilha. Recepção com checklist administrativo, km, protocolo curto e vínculo opcional ao agendamento.
- PostgreSQL isolado, RLS forçada, sem DELETE, alterações restritas à unidade/status da agenda; validação e idempotência antes de publicar.
- AUTO-00: o contrato existente Commerce `anna.commercial.order-draft.v1` já reconhece origem anna-auto; reutilizar catálogo, cliente/estoque/caixa/recebíveis pelo núcleo GC; Business financeiro/fiscal/licitações só com contratos homologados; Connect futuro; atualização central via Portal. Não duplicar pagamento/contabilidade. Nenhum vínculo comercial nesta versão. Planos de caixa, hardware, PNCP, fiscal, fotos, status público e OS completa permanecem em etapas posteriores.

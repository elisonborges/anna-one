# Beauty Pro v0.0.23 — homologação Web Push com janela limitada
- Padrão desativado; `PUSH_DELIVERY_MODE=pilot`, flag, organização, unidade fictícia e código de uma reserva exata obrigatórios, com validade de até 90 minutos. Uma tentativa no dia e no mês. O cliente aceita no dispositivo; não há concessões comerciais.
- Verifica escopo e janela antes de inscrição, claim e início; TTL limitado à janela restante. Expiração não pode autorizar um novo envio. A reserva permanece independente. Sem nova migração, sem custo, sem e-mails ou WhatsApp ativados.
- Para encerrar o piloto: desabilitar Worker e a opção do estabelecimento, cancelar apenas reserva fictícia, pausar agenda e deixar unidade inativa; confirmar remoção das credenciais de dispositivo sem apagar o histórico.
- O aceite do serviço Web Push não comprova a exibição: o usuário confirma no próprio dispositivo.

## Continuidade da publicação
- A nova versão 0.0.24 reforça a revogação dos profissionais: ver [nota da versão](bar-17-professional-revocation.md). Esta referência também mantém a publicação automática compatível com a lista histórica de arquivos de release.

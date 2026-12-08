# AnnA Flow — Plano Diretor / Jornada Digital — Revisão v1.0
**AO-FLOW-PD-001 • 08/12/2026 • Planejamento aprovado • Uso interno**

> Registro de continuidade do Plano Diretor AnnA Flow: versão documental 1.0 consolidada para a Jornada Digital. Documento completo editável também registrado na Biblioteca do projeto. A aprovação de planejamento não autoriza implementação, migração, alteração de produção ou publicação.

## Estado de referência
- v1.5.18: última publicação confirmada no Render `anna-flow-homologacao` da branch `feature/anna-flow-online` (PR #102, merge `c47b3b5809ba11a7abaec5f556d46c614eda2d77`). Homologação funcional completa pendente.
- Bases existentes: emissão por serviço e prioridade, numeração diária, Particular/Convênio por unidade, filas, guichês, transferências, impressão e histórico operacional limitado. Nada de QR individual, página pública de senha ou envio automático do histórico está declarado como implementado.
- Complemento de 29/11/2026: `05_AnnA_Flow_Atualizacao`, integração opcional com AnnA Display, eventos de chamada e independência operacional. Preservado como referência, não substituído.
- Referências conceituais aprovadas: Qmatic (jornada), Qminder (histórico), Waitwhile (mobile), Wavetec (multicanal), QLess (autonomia controlada), Skiplino (QR temporário). Sem dependência comercial ou cópia de interfaces proprietárias.

## Escopo funcional aprovado
**Dois QR Codes separados:**
1. **QR da unidade — entrada:** cartaz, recepção ou totem; escolha Normal/Preferencial, Particular/Convênio (quando habilitado) e serviço; criação de senha dentro da fila existente, observando horário, lotação, modalidade presencial/remota e mecanismos de prevenção de abuso. QR estático ou rotativo conforme política. Nunca concede leitura de jornada alheia.
2. **QR individual da senha — acompanhamento:** impresso ou digital; token imprevisível e revogável; acompanhamento sem app, com status de espera, chamada, destino, encaminhamentos e conclusão. Nunca concede direito de emitir novas senhas. O uso de papel permanece equivalente ao digital e não reinicia a posição.

**Jornada:** histórico de eventos administrativos persistentes (emissão, chamada, repetição, encaminhamento, ausência, retorno e conclusão), com data/hora, unidade, serviço, destino e correlacionamento por ID imutável diferente do número público. Acompanhamento por celular, histórico administrativo e relatório utilizam a mesma fonte de eventos.

**Relatório individual:** solicitação facultativa por e-mail, após confirmação do endereço e autorização para acessar aquela jornada; link temporário seguro, minimização de dados, auditoria e política de retenção. Não enviar diagnósticos, prontuários ou dados clínicos. Definir requisitos LGPD com o Jurídico AnnA One antes da ativação.

**Evolução móvel:** posição/tempo estimado somente quando cálculo confiável considera prioridade, serviços, filas e encaminhamentos; mensagens e alertas opcionais; compartilhamento com acompanhante apenas se autorizado; pesquisas de satisfação; acessibilidade mobile-first (meta WCAG 2.2 AA).

## Administração institucional
Configuração por unidade: QR de entrada, presencial/remoto, janela de horário, limite e capacidade, QR de comprovante, campos públicos, estimativa, avisos, relatórios, retenção, expiração e revogação, auditoria, opt-in. Recursos novos começam desligados até configuração explícita. Não duplicar filas nem desrespeitar numeração e política de convênios existentes.

## Roadmap aprovado — prioridades
| Versão | Entrega | Situação |
|---|---|---|
| **v1.5.19 — Senha Digital** | ID de jornada, eventos persistentes, QR individual e acompanhamento protegido por celular | Planejada / aprovada; não implementada |
| **v1.5.20 — Entrada Digital** | QR de unidade, emissão móvel, horários, presença, limites e QR temporário | Planejada / aprovada; não implementada |
| **v1.5.21 — Jornada e Relatórios** | Histórico completo, solicitação e envio seguro de relatório administrativo por e-mail | Planejada / aprovada; não implementada |
| **v1.5.22 — Experiência Avançada** | Estimativas fundamentadas, alertas, acompanhante autorizado, pesquisas e métricas | Planejada / aprovada; não implementada |

## Arquitetura, segurança e custo
- Autorização por instituição/unidade; token público diferente do ID interno; geração criptograficamente segura, validade, revogação e rate limit. Evitar enumerar senhas e vazar informações sensíveis.
- Emissão e evento gravados de modo transacional/idempotente. Transferência mantém senha e identidade da jornada. APIs públicas mostram apenas o mínimo permitido.
- A fila operacional atual mantém histórico recente limitado; **não** tratar esse histórico como relatório permanente. Projetar migração aditiva com backup e validação antes de mudar esquema.
- Entrada móvel remota configurável, sem supor que geolocalização ou QR de cartaz isoladamente prova presença.
- Baixo consumo e infraestrutura já disponível: frontend web leve, geração QR com biblioteca livre, Neon conforme limites e envio por provedor já integrado, condicionados a testes e sem promessa de custo zero garantido.
- Integrações opcionais: AnnA Portal/Master (identidade/acesso), Connect (eventos), Business (licença), Recepção e Display (chamadas sem dados sensíveis). Flow funciona sem Display.

## Testes e critérios de liberação
1. Regressão das funções existentes: fila, prioridade, convênio, numeração diária, guichês, encaminhamento, totem, impressão 58/80 mm e A4.
2. Controle de acesso: tokens inválidos, expirados, revogados, cruzamento de unidades, leitura alheia e tentativas repetidas.
3. Concorrência/idempotência, confirmação de presença, restrições por unidade e antifraude.
4. QR impresso e digital em smartphones; acessibilidade; operação sem celular; indicadores com incerteza.
5. Integridade, retenção, recuperação e exportação dos eventos; relatório e confirmação do destinatário sem dados clínicos.
6. Teste com dados fictícios em ambiente isolado; registrar versões, limitações, aprovação, commits e permissão explícita antes da publicação.

## Próxima prioridade
**v1.5.19 — Senha Digital.** Conferir schema e API reais, desenhar contratos do ID da jornada/eventos/tokens, implementar incrementalmente em branch própria e validar sem emitir senhas reais, mantendo a v1.5.18 operacional. **Não publicar sem autorização específica.**

## Controle documental
- 29/11/2026: complemento de integração AnnA Display, revisão 1.0, permanece válido.
- 08/12/2026: AO-FLOW-PD-001 v1.0, consolidação e inclusão da Jornada Digital v1.5.19–v1.5.22; planejamento integralmente aprovado pelo responsável.

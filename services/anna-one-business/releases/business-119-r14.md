# Business 1.2.0-dev.119-r14 — Etapa 14
- Reutiliza checkout InfinitePay existente (076–078). A origem contratual exata de 078 já estava aplicada; agora a API fornece a única parcela compatível e não aceita seleção por UUID livre.
- Geração de links reais exige configuração específica de lojista e INFINITEPAY_LIVE_CREATE=true; desligado por padrão. Não cancela links existentes. A confirmação recupera registro anterior sem consultar novamente o provedor; timeout de criação não inicia segunda tentativa.
- Confirmação não cria obrigação, baixa, pagamento bancário ou licença. Conciliação exige extrato e contrato exato, mantém bruto/taxa/líquido distintos e preserva revisões e estornos. Projeção de caixa usa líquido; vínculo de conta permanece explícito.
- Testes locais e CI com provedor simulado e banco descartável: duas parcelas de R$ 100,01 (avulsa e contratual), R$ 3,01 de taxa, R$ 97,00 líquidos. Sem cobrança ou envio de dados reais.
- Pendências: aprovação da conta de lojista AnnA Business, homologação real e tratamento fiscal/contábil profissional de taxas, estornos e recebimentos. Não copiar credenciais de outros módulos nem habilitar geração real implicitamente.

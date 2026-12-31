# AUTO05 — AnnA Auto v0.0.8
- Nova aba de pós-venda com OS entregues, placa fictícia, retorno aberto, acompanhamento pendente/atrasado e histórico.
- prazo adicional de garantia de 1–365 dias, escopo de peças/serviços e referência à data de entrega. Registro informativo, não bloqueia retorno nem define direitos legais; cada revisão é preservada e o caso conserva o prazo registrado na sua abertura.
- Retorno vinculado à OS original, motivo estruturado, quilometragem coerente, análise, encaminhamento e resolução. Pode ser registrado mesmo sem prazo ou após seu encerramento. Uma pendência ativa por OS; outras após resolução, até oito fictícias.
- Acompanhamento interno com data, situação e histórico; nenhuma mensagem real enviada. Nenhuma OS original reaberta, peça movimentada, transação, cobrança ou emissão fiscal.
- Migração aditiva 005: tabela append-only com FK ao evento da entrega, RLS forçado, papel de aplicação apenas SELECT/INSERT. Controle Master, unidade ativa, revisão exata, trava por organização, reenvio idempotente e limites.
- Comercialização, modalidades legais, comunicação externa e homologação de clientes permanecem bloqueadas.

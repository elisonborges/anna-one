# Etapa 7 — GED e gestão fiscal declaratória (119-r7)

- Migração 088 aditiva: sete comandos idempotentes, proprietário, RLS e SERIALIZABLE. Recibos retêm somente hash/identificadores/revisão; os PDFs continuam em suas versões privadas, com integridade SHA-256.
- Novo cumprimento fiscal interno exige comprovante fiscal GED vinculado à mesma empresa. Histórico anterior é intocado. Datas opcionais inválidas não viram silenciosamente campos vazios.
- Cancelamento fiscal já realizado externamente pode ser registrado com data, justificativa, referência externa e outro documento GED fiscal da mesma empresa; evento único, original imutável. O painel passa a mostrar cancelamento declarado e exclui o valor dos documentos emitidos do indicador. Não transmite/emite/cancela oficialmente nem gera estorno.
- Navegação lateral agrupada em treze áreas recolhíveis, preserva 68 telas. Limite de altura e rolagem própria; ao selecionar uma página, conteúdo volta para o topo. No celular o menu abre sob demanda e recolhe após escolha.
- Campos curtos (UF, códigos, natureza e datas) ocupam colunas compactas; campos de texto/documentos mais largos. Identidade navy/azul, cabeçalho, rodapé, contraste, ícones e fontes existentes preservados; CSS versionado.
- Testes usam somente dados fictícios, inclusive PDF sintético e limite de 1 MiB; nenhuma obrigação real, documento fiscal oficial, emissão ou transmissão. Regras vigentes, cálculo fiscal e emissão real dependem de documentação oficial, credenciais e validação profissional próprias.

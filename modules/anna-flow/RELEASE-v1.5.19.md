# AnnA Flow v1.5.19 — Fundamentos multi-institucionais
- Centrais, órgãos participantes e vínculos de unidades existentes: cadastro, edição, inativação segura e reativação.
- Administrador institucional limitado ao seu cliente; Master configura participações de outros clientes. Vínculo estrutural não amplia autorizações operacionais nem torna filas compartilhadas.
- ID UUID interno por senha emitida; eventos administrativos persistentes e transacionais de emissão, chamada, rechamada, ausência, retorno, transferência e conclusão. Senhas legadas recebem ID ao primeiro evento posterior à atualização; o histórico anterior não é reconstruído.
- Migração SQL aditiva, compatível com a operação anterior. Aplicar migration-v1.5.19.sql antes do deploy; não remover tabelas durante rollback.
- Sem novo provedor ou alterações de credenciais.
- Próxima etapa v1.5.20: infraestrutura compartilhada e encaminhamento autorizado entre órgãos; v1.5.21: identificação na recepção.
- Tests: node --test tests/v1519.test.cjs. Homologação física e login real ainda necessários.

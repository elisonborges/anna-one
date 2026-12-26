# AnnA Master e Portal — Etapa 1: diagnóstico e consistência de acesso no Hub
Data: 26/12/2026. Escopo: apresentação e revalidação de acessos no Portal central. Não modifica a autoridade de autorização, login, credenciais ou dados.

## Inventário e diagnóstico
- Fonte consultada: main 73ab4a9597e9314ddaa529de5e396c5c0461d622. Cadastro central: 31 códigos de módulos disponíveis, todos representados em um card canônico no Hub; demais cards não são novas autorizações. Antes: 47 cards, incluindo duas apresentações de Analytics com o mesmo destino, uma somente Master e outra canônica.
- Consulta agregada de produção (somente leitura): 4 instituições ativas, 10 concessões institucionais manuais habilitadas, 1 permissão individual habilitada, 3 vínculos ativos e 2 cadastros Master. Não foram consultadas identidades ou permissões nominais. Nenhum cadastro foi criado, modificado ou removido.
- Autoridade central: /health/db respondeu connected; /v1/admin/authorize e /v1/institution/me retornaram HTTP 401 sem sessão. O código histórico recuperado no repositório não representa a versão central completa publicada; a proteção de deploy anterior permanece intacta (security/central-worker-release/README.md).
- A lista institucional é uma união de módulos de vínculos ativos, não um recorte por instituição selecionada. A interface usava o nome e papel da primeira instituição, podendo induzir à interpretação incorreta do escopo. Não é possível prometer filtro por instituição usando a resposta agregada; o módulo deve revalidar a organização escolhida.
- O Hub filtrava Analytics por código/nome exatos, mas não removia defensivamente Service Desk da lista agregada antes da checagem dedicada. A fonte histórica central já exclui Service Desk; isto era uma inconsistência de defesa em profundidade na UI, não evidência de acesso indevido no backend. Contextos inconsistentes podiam mostrar módulos antes de confirmar instituições; após retorno do cache de navegação, a UI podia conservar uma projeção previamente autorizada.

## Implementação
- Política consultiva com confirmação Master explícita; projeção institucional só após payload coerente; Service Desk e Analytics exclusivamente por verificações dedicadas. Mantidos os códigos canônicos, aliases legados existentes, favoritos, filtros e destinos. Retirado apenas card Analytics redundante; todos os 31 códigos preservados.
- Apresentação verdadeira de múltiplas instituições, sem atribuir as concessões agregadas à primeira organização. Administração institucional visível somente para papel confirmado; Connect exige resposta específica autorizada, preservando a validação atual.
- Revalidação manual e retorno de navegação (BFCache), e retorno à aba após 30 segundos. Sem rotina periódica nova. Limpa cards/menus e contexto anterior antes da reconsulta; descarta respostas de gerações obsoletas. Requisições com timeout/sem cache e sem redirecionamento; mantém acesso independente. Logout central confirmado antes de redirecionar e sinaliza outras abas Hub; em erro, permanece sem cards até nova verificação.
- Compacto no padrão AnnA One. A lista de módulos é uma facilidade de navegação, nunca a autoridade de controle de acesso.

## Validação
Testes unitários de política, auditoria de catálogo e ensaios de Chromium com respostas sintéticas em cinco larguras (390, 768, 1024, 1363, 1600 px); contexto misto, legado, falha de serviço dedicado, revogação, Master, revalidação e encerramento central. Nenhum dado ou sessão reais são usados em CI. Validação posterior da página publicada em consulta Master, sem alteração de registros.

## Próximas etapas recomendadas
1. Matriz real de autorizações por instituição, papel e módulo: inventariar 31 códigos e capacidades não cadastradas sem criar concessões automáticas; testar negações no backend e conferir hierarquia matriz/filial, permissões individuais, estados suspenso/revogado, e perfil legado de administrador; preservar acesso efetivo atual.
2. Gestão de usuários/convites e ciclo de adesão/recuperação de senha pelo Portal, sem duplicidade de conta, organização ou cadastro.
3. Governança comercial e módulos com contrato específico (Business, Display, Analytics, Service Desk, Connect); não confundir catálogo público e apresentação com licença efetiva.
4. Revisão de credencial restrita e dependências, validação de release central reprodutível; aposentadoria da credencial legada somente após evidências e autorização específica. Nunca executar o workflow legado.
5. Otimização Master, painéis, testes de ponta a ponta e manual. Aceite institucional com contas reais permanece separado.

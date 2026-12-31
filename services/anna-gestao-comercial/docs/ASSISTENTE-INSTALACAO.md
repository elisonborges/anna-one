# Assistente de instalação · AnnA Commerce PDV v0.2.46

O instalador candidato Windows mantém os arquivos e dados do usuário. Não exige Python instalado. Use exclusivamente dados fictícios durante a homologação. Encerre versões anteriores e faça backup antes de atualizar.

## Escolher função deste computador

No primeiro uso, **Iniciar PDV** abre o assistente local no navegador. Escolha:

- **Computador único:** venda, estoque e administração; servidor restrito à própria máquina, sem internet.
- **Servidor + caixa:** base única da loja e acesso dos demais terminais; informe IP privado reservado, porta, sub-rede autorizada, certificado TLS e caminho da chave preparados pelo responsável técnico. O assistente verifica endereço, sub-rede e par de arquivos; não concede confiança ao certificado, não cria regras de firewall e não abre o acesso público. Confirme o certificado e o firewall restrito em ambos os equipamentos antes do piloto.
- **Somente caixa:** informe o IP privado e a porta do servidor já instalado. Abre HTTPS no navegador; não cria nem inicia banco/servidor próprio. Entre com operador e pareamento entregues pelo administrador. Não copie a chave TLS do servidor ou o banco para o caixa cliente.

A configuração fica no perfil local do Windows, não no arquivo SQLite. Não armazena PIN, chave de pareamento, token ou conteúdo de certificado/chave. Para mudar, encerre o PDV e abra **Configurar AnnA Commerce PDV** no menu Iniciar (ou CONFIGURAR-PDV.cmd no portátil). Não inicie servidor de versões anteriores em paralelo. A trava do launcher impede dois servidores iniciados pelo mesmo launcher/usuário; não substitui o procedimento de isolamento de máquinas e versões antigas.

A [demonstração visual](https://annaone.com.br/services/anna-gestao-comercial/web/setup.html) é somente uma prévia: nenhum comando, instalação, dado ou credencial é enviado. O código local continua aceitando os parâmetros de linha de comando documentados para assistência técnica, sem necessidade de usá-los no fluxo normal.

## Homologação

Testes: local/cliente/servidor, endereços públicos rejeitados, TLS inválido rejeitado, persistência atômica, rotas do assistente com token e origem locais, trava de processo e preservação do banco. A ligação física, configuração de certificados de confiança, firewall e desempenho do equipamento requerem homologação presencial. Nenhuma permissão Master, pagamento, emissão fiscal ou operação comercial é liberada por este assistente.

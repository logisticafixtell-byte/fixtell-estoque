# FIXTELL ESTOQUE — Preparação para integração com IXC

## Situação desta entrega

Esta versão prepara a estrutura interna para a futura integração, mas **não realiza chamadas à API IXC**. A sincronização permanece desativada até o TI obter e validar a documentação oficial, credenciais, permissões e ambiente de testes do IXC.

## Arquitetura preparada

- Módulo isolado: `app/integrations/ixc_sync.py`.
- Banco auxiliar com caixa de entrada de eventos (`ixc_event_inbox`).
- Fila de sincronização (`ixc_sync_queue`) com chave de idempotência única, tentativas e estado.
- Mapeamento de produtos (`ixc_product_map`) entre ID local e ID do IXC.
- Auditoria (`ixc_sync_audit`) para registrar antes/depois, origem, operador e resultado.
- Configuração singleton `ixc_integration_config`, inicialmente `enabled=0` e `mode=manual`.
- As tabelas são criadas no startup e não alteram `app_state`, produtos ou saldos atuais.

## Regras de negócio a validar com o IXC

| Evento confirmado no IXC | Tratamento desejado no FIXTELL |
|---|---|
| Entrada confirmada | Somar ao saldo IXC e ao físico, atribuindo endereço/área de recebimento quando definido |
| Saída/baixa confirmada | Reduzir saldo IXC e físico; registrar evento de origem |
| Requisição concluída com baixa | Baixar fisicamente uma única vez, usando ID único da requisição/baixa |
| Requisição cancelada/estornada | Reverter somente se a baixa original tiver sido aplicada e o estorno for confirmado |
| Transferência interna | Mover entre endereços; não classificar como consumo nem reduzir total físico |
| Evento repetido | Ignorar como duplicado por ID externo/chave de idempotência |
| Evento sem mapeamento ou saldo insuficiente | Colocar em erro/pendência para conciliação; não inventar produto nem saldo |

**Atenção:** confirmar com o TI se a API fornece eventos de baixa de requisição, estorno, transferência, identificador imutável, data efetiva, quantidade, produto e depósito. A palavra “saída” pode representar operações diferentes no IXC; só o tipo/documentação oficial deve determinar o tratamento.

## Fluxo recomendado

1. Receber webhook ou consultar alterações pela API (método depende da documentação IXC).
2. Validar autenticação, assinatura, origem e formato.
3. Registrar o evento em `ixc_event_inbox` com identificador externo único.
4. Resolver o produto por `ixc_product_map`.
5. Validar tipo, quantidade, depósito, estado e se o evento já foi processado.
6. Aplicar alteração em transação SQLite, incluindo saldo físico/IXC, movimento e auditoria.
7. Marcar o evento como processado e guardar referência externa.
8. Em falha temporária, reagendar a fila; em falha de regra, deixar pendente para conciliação.

Nunca atualizar saldos antes de confirmar o evento e seu mapeamento. A aplicação da movimentação e a marcação de evento processado devem ser atômicas para impedir baixa duplicada.

## Requisitos que o TI precisa obter

- Documentação oficial da API e versão do IXC instalada.
- URL/base de API e ambiente de homologação.
- Método de autenticação, escopos/permissões e política de renovação de credencial.
- Endpoints/recursos para produtos, estoque, depósitos, entradas, saídas, requisições, baixas, cancelamentos e transferências.
- Suporte a webhook ou estratégia de polling; limites de requisição e paginação.
- Identificador único e imutável por evento/movimentação e política de reenvio.
- Como identificar depósito/almoxarifado e unidade de medida.
- Regras de estorno, cancelamento parcial e baixa parcial.

## Docker e futura nuvem

- Docker continua sendo o modo de execução desta versão; o volume `./data:/app/data` permanece responsável pela persistência.
- Não colocar credenciais IXC no HTML, JavaScript, ZIP público ou repositório. Guardar segredos no ambiente/secret manager do servidor.
- A aplicação atual ainda contém `require_lan()` aplicado às rotas, inclusive login e saúde. Isso é intencional para o cenário LAN atual, mas **bloqueia uso público pela internet**. Antes da nuvem, o TI precisa substituir a restrição LAN por uma camada segura: HTTPS, proxy reverso confiável, cookies Secure/HttpOnly/SameSite, proteção CSRF, rate limit, política de CORS restrita, firewall e autenticação/ autorização server-side. Não basta liberar IP ou confiar cegamente em `X-Forwarded-For`.
- Para múltiplas instâncias em nuvem, avaliar banco servidor (PostgreSQL) em vez de SQLite em volume compartilhado. Não montar o mesmo arquivo SQLite em vários containers simultaneamente.
- Configurar backups automatizados, retenção, teste de restauração, monitoramento e logs sem tokens/segredos.

## O que ainda não está implementado

- Chamadas reais à API IXC.
- Webhook/polling e autenticação IXC.
- Aplicação automática de entradas/saídas/requisições.
- Tela operacional de fila e conciliação.
- Migração de SQLite para PostgreSQL.

Esses itens dependem da documentação e da decisão técnica do TI. O modo manual atual deve continuar disponível durante a homologação e como contingência.

# Empório Muniz — Sistema Integrado de Gestão ERP & CRM

Plataforma web completa (ERP + CRM + PDV) desenvolvida em **português brasileiro** com foco em empórios gastronômicos, adegas e mercearias artesanais.

---

## 1. Arquitetura e Decisões Técnicas

Como o repositório foi iniciado do zero, adotou-se uma stack TypeScript ponta a ponta, modular e autocontida (zero dependência de servidor externo de banco para execução imediata):

- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + React Router 7 + Recharts + Lucide Icons.
- **Backend / API REST:** Node.js (v26) + Express 5 + Zod (validação estrita de payloads) + `node:sqlite` (`DatabaseSync` com `PRAGMA foreign_keys = ON`, modo `WAL` e transações ACID `BEGIN IMMEDIATE` para operações críticas).
- **Persistência Relacional:** Banco SQLite relacional (`data/emporio-muniz.sqlite`) com 20 tabelas normalizadas e integridade referencial. Todos os valores monetários são armazenados em centavos inteiros (`INTEGER`) para eliminar imprecisões de ponto flutuante.
- **Segurança, Autenticação e RBAC:**
  - Senhas com hash `scrypt` + salt aleatório de 16 bytes e comparação em tempo constante (`crypto.timingSafeEqual`).
  - Sessões persistidas em banco com token SHA-256 em cookie `HttpOnly` e `SameSite=Lax`.
  - Controle de acesso granular baseado em perfis (`ADMIN`, `GERENTE`, `CAIXA`, `ESTOQUISTA`) validado tanto nas rotas da API quanto na interface.
- **Configurações Regionais:** Moeda `R$` (`pt-BR`), datas `DD/MM/AAAA`, fuso horário `America/Sao_Paulo`.
- **Exportações:** PDF formatado com `jsPDF` + `jspdf-autotable` e planilhas reais `.xlsx` geradas no servidor com `ExcelJS`.

---

## 2. Módulos Implementados

1. **Dashboard Principal (`/`)**: 10 KPIs em tempo real, 5 gráficos interativos (vendas por período, produtos mais vendidos, categorias mais comercializadas, evolução do faturamento e desempenho mensal) e central de alertas (estoque baixo, lotes próximos/vencidos, vencimentos financeiros e aniversariantes).
2. **Cadastro de Produtos & Categorias (`/produtos`)**: Controle completo de SKU, código de barras, foto, unidade de medida (`un`, `kg`, `g`, `L`, `ml`, etc.), cálculo automático de margem/markup, detecção de baixa rentabilidade, importação e exportação CSV.
3. **Controle de Estoque (`/estoque`)**: Entradas, saídas, ajustes, registro de perdas, bloqueio de estoque negativo, alertas de reposição, histórico completo de movimentações com usuário/motivo e inventário físico com aplicação em lote.
4. **Controle de Validade & Lotes (`/validade`)**: Cadastro de lotes com fabricação/validade, janelas configuráveis (30, 15, 7 e 3 dias), alocação automática FEFO no PDV e descarte com baixa integrada ao estoque e ao financeiro.
5. **PDV – Frente de Caixa (`/pdv`)**: Pesquisa rápida e leitura de código de barras, quantidades fracionadas, descontos por item ou venda, cupom e resgate de fidelidade, pagamento único ou dividido (Dinheiro com troco, PIX, Débito, Crédito, VR, A Prazo), chave de idempotência contra duplicidades, comprovante imprimível, cancelamento mediante autorização gerencial e abertura/fechamento de caixa.
6. **CRM – Gestão de Clientes (`/clientes`)**: Cadastro completo, validação de CPF, histórico de compras, ticket médio, frequência, produtos preferidos, aniversariantes do mês, segmentação (VIP, Recorrente, Novo, Inativo) e governança LGPD (registro de consentimento, portabilidade em JSON e anonimização irreversível).
7. **Fornecedores (`/fornecedores`) & Compras (`/compras`)**: Pedidos de compra e recebimento atômico com atualização de estoque, recálculo de custo médio ponderado e margem, criação opcional de lotes com validade e geração automática de Contas a Pagar.
8. **Gestão Financeira (`/financeiro`)**: Contas a pagar e a receber, receitas/despesas, categorias financeiras, fluxo de caixa realizado e separação explícita entre Faturamento (competência), Lucro Bruto Estimado, Resultado Operacional e Fluxo de Caixa.
9. **Programa de Fidelidade (`/fidelidade`)**: Regras configuráveis de pontuação, cupons por segmento, promoções por produto/categoria, ranking de membros e campanha de bonificação de aniversariantes.
10. **Relatórios Gerenciais (`/relatorios`)**: 11 relatórios filtráveis por data, categoria, produto e fornecedor com exportação em PDF e Excel (`.xlsx`).
11. **Usuários, Permissões & Auditoria (`/usuarios`) e Configurações (`/configuracoes`)**: Gestão de usuários, matriz editável de permissões por perfil, trilha de auditoria e gerenciamento de dados demonstrativos vs operação real.

---

## 3. Dados de Demonstração vs Operação Real

Ao iniciar pela primeira vez, o sistema disponibiliza um conjunto de **Dados de Demonstração** claramente identificado com o selo **Demo** e aviso no painel, permitindo avaliar imediatamente gráficos, alertas e fluxos.
Em **Configurações → Gerenciamento de Dados de Demonstração**, o administrador pode clicar em **"Limpar Dados de Demonstração"** para remover os registros fictícios e iniciar a operação real preservando usuários, categorias e parâmetros.

### Perfis Iniciais para Avaliação
- **Administrador:** `admin@emporiomuniz.com.br` / `Admin@123`
- **Gerente:** `gerente@emporiomuniz.com.br` / `Gerente@123`
- **Operador de Caixa:** `caixa@emporiomuniz.com.br` / `Caixa@123`
- **Estoquista:** `estoque@emporiomuniz.com.br` / `Estoque@123`

---

## 4. Como Executar

```bash
# Instalar dependências
npm install

# Executar em desenvolvimento (API :3001 + Vite :5173)
npm run dev

# Executar suíte de testes automatizados
npm test

# Gerar build de produção (frontend + servidor)
npm run build

# Executar em produção (porta 3001 servindo API e SPA)
npm start
```

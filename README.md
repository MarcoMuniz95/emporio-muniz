# Empório Muniz — Sistema Integrado de Gestão ERP & CRM

Plataforma web completa (ERP + CRM + PDV) desenvolvida em **português brasileiro** com foco em empórios gastronômicos, adegas e mercearias artesanais.

---

## 1. Arquitetura e Decisões Técnicas

Como o repositório foi iniciado do zero, adotou-se uma stack TypeScript ponta a ponta, modular e autocontida (zero dependência de servidor externo de banco para execução imediata):

- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + React Router 7 + Recharts + Lucide Icons.
- **Backend / API REST:** Hono + TypeScript + Zod + Web Crypto API (PBKDF2-SHA256), rodando nativamente tanto em **Cloudflare Workers + D1 (Plano Gratuito)** quanto localmente em Node.js (`@hono/node-server` + `node:sqlite`).
- **Persistência Relacional:** Banco SQLite / **Cloudflare D1** com 21 tabelas normalizadas (incluindo `media_assets` para armazenar logos e fotos de produtos sem exigir Cloudflare R2 ou add-ons pagos). Todos os valores monetários são armazenados em centavos inteiros (`INTEGER`) para eliminar imprecisões de ponto flutuante.
- **Segurança, Autenticação e RBAC:**
  - Senhas com hash PBKDF2-HMAC-SHA256 (Web Crypto API nativa) + salt aleatório de 16 bytes e comparação em tempo constante.
  - Sessões persistidas em banco com token SHA-256 em cookie `HttpOnly`, `SameSite=Lax` (e `Secure` em HTTPS).
  - Controle de acesso granular baseado em perfis (`ADMIN`, `GERENTE`, `CAIXA`, `ESTOQUISTA`) validado tanto nas rotas da API quanto na interface.
- **Configurações Regionais:** Moeda `R$` (`pt-BR`), datas `DD/MM/AAAA`, fuso horário `America/Sao_Paulo`.
- **Exportações:** PDF formatado com `jsPDF` + `jspdf-autotable` e planilhas reais `.xlsx` geradas por um gerador OOXML puro em TypeScript (zero dependências Node, compatível com Cloudflare Workers).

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

## 4. Como Executar e Hospedar na Cloudflare (Plano Gratuito)

```bash
# Instalar dependências
npm install

# Desenvolvimento local no runtime Cloudflare Workers + D1 local (porta 5173)
npm run dev

# Executar suíte de testes automatizados
npm test

# Gerar build de produção (TypeScript + Cloudflare Worker + Static Assets)
npm run build

# Autenticar na Cloudflare (uma única vez) e publicar no plano gratuito (*.workers.dev)
npx cf auth login
npm run deploy
```

> **Plano Gratuito Cloudflare:** o sistema utiliza **Cloudflare Workers Free + Workers Static Assets + D1 Free** (configurado em `cloudflare.config.ts` e `migrations/0001_init.sql`). O banco D1 `emporio-muniz-db` é provisionado automaticamente no deploy e inicializado no primeiro acesso; logos e imagens de produtos são armazenados na tabela `media_assets` do D1, sem necessidade de R2 ou serviços pagos.

---

## 5. Instalador Desktop para Windows (.exe)

O projeto também gera um aplicativo desktop nativo para Windows (x64) com servidor local e banco SQLite (`node:sqlite`) embutidos — sem precisar instalar Node.js nem configurar servidor externo.

```bash
# Gerar o instalador NSIS em release/Emporio-Muniz-Setup-1.0.0.exe
npm run desktop:build

# Executar localmente no modo desktop (Electron) para desenvolvimento
npm run desktop:start
```

- **Persistência segura:** o banco de dados local fica salvo em `%APPDATA%\Empório Muniz\data\emporio-muniz.sqlite`, preservando todos os registros entre atualizações do instalador.
- **Download pronto:** você também pode baixar o arquivo `Emporio-Muniz-Setup-1.0.0.exe` diretamente na aba **Releases** deste repositório no GitHub.

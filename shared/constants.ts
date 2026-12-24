export const APP_TIMEZONE = 'America/Sao_Paulo';

export const USER_ROLES = ['ADMIN', 'GERENTE', 'CAIXA', 'ESTOQUISTA'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Administrador',
  GERENTE: 'Gerente',
  CAIXA: 'Operador de Caixa',
  ESTOQUISTA: 'Estoquista',
};

export const PERMISSION_DEFINITIONS = [
  { key: 'dashboard.view', label: 'Visualizar Dashboard', module: 'Dashboard' },
  { key: 'products.view', label: 'Visualizar Produtos', module: 'Produtos' },
  { key: 'products.manage', label: 'Cadastrar / Editar / Excluir Produtos', module: 'Produtos' },
  { key: 'stock.view', label: 'Visualizar Estoque e Movimentações', module: 'Estoque' },
  { key: 'stock.manage', label: 'Movimentar Estoque / Inventário / Perdas', module: 'Estoque' },
  { key: 'validity.view', label: 'Visualizar Lotes e Validades', module: 'Validade' },
  { key: 'validity.manage', label: 'Gerenciar Lotes e Descarte de Validade', module: 'Validade' },
  { key: 'pdv.operate', label: 'Operar PDV e Registrar Vendas', module: 'PDV' },
  { key: 'pdv.cancel', label: 'Autorizar Cancelamento de Vendas', module: 'PDV' },
  { key: 'customers.view', label: 'Visualizar Clientes (CRM)', module: 'CRM' },
  { key: 'customers.manage', label: 'Cadastrar e Editar Clientes', module: 'CRM' },
  { key: 'customers.lgpd', label: 'Exportar / Anonimizar Dados LGPD', module: 'CRM' },
  { key: 'suppliers.view', label: 'Visualizar Fornecedores', module: 'Fornecedores' },
  { key: 'suppliers.manage', label: 'Cadastrar e Editar Fornecedores', module: 'Fornecedores' },
  { key: 'purchases.view', label: 'Visualizar Pedidos de Compra', module: 'Compras' },
  { key: 'purchases.manage', label: 'Criar / Editar Pedidos de Compra', module: 'Compras' },
  { key: 'purchases.receive', label: 'Receber Mercadorias', module: 'Compras' },
  { key: 'financial.view', label: 'Visualizar Financeiro e Fluxo de Caixa', module: 'Financeiro' },
  { key: 'financial.manage', label: 'Lançar Contas, Receitas e Despesas', module: 'Financeiro' },
  { key: 'cash_register.manage', label: 'Abrir e Fechar Caixa', module: 'Financeiro' },
  { key: 'loyalty.view', label: 'Visualizar Programa de Fidelidade', module: 'Fidelidade' },
  { key: 'loyalty.manage', label: 'Configurar Regras, Cupons e Promoções', module: 'Fidelidade' },
  { key: 'reports.view', label: 'Visualizar Relatórios', module: 'Relatórios' },
  { key: 'reports.export', label: 'Exportar Relatórios (PDF / Excel)', module: 'Relatórios' },
  { key: 'users.manage', label: 'Gerenciar Usuários e Permissões', module: 'Administração' },
  { key: 'settings.manage', label: 'Configurar Sistema e Dados Demo', module: 'Administração' },
  { key: 'audit.view', label: 'Visualizar Histórico de Auditoria', module: 'Administração' },
] as const;

export type PermissionKey = (typeof PERMISSION_DEFINITIONS)[number]['key'];

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  ADMIN: PERMISSION_DEFINITIONS.map((p) => p.key),
  GERENTE: [
    'dashboard.view',
    'products.view',
    'products.manage',
    'stock.view',
    'stock.manage',
    'validity.view',
    'validity.manage',
    'pdv.operate',
    'pdv.cancel',
    'customers.view',
    'customers.manage',
    'customers.lgpd',
    'suppliers.view',
    'suppliers.manage',
    'purchases.view',
    'purchases.manage',
    'purchases.receive',
    'financial.view',
    'financial.manage',
    'cash_register.manage',
    'loyalty.view',
    'loyalty.manage',
    'reports.view',
    'reports.export',
    'audit.view',
  ],
  CAIXA: [
    'dashboard.view',
    'products.view',
    'stock.view',
    'pdv.operate',
    'customers.view',
    'customers.manage',
    'cash_register.manage',
    'loyalty.view',
  ],
  ESTOQUISTA: [
    'dashboard.view',
    'products.view',
    'products.manage',
    'stock.view',
    'stock.manage',
    'validity.view',
    'validity.manage',
    'suppliers.view',
    'purchases.view',
    'purchases.receive',
  ],
};

export const PRODUCT_UNITS = [
  { value: 'un', label: 'Unidade (un)' },
  { value: 'kg', label: 'Quilograma (kg)' },
  { value: 'g', label: 'Grama (g)' },
  { value: 'L', label: 'Litro (L)' },
  { value: 'ml', label: 'Mililitro (ml)' },
  { value: 'cx', label: 'Caixa (cx)' },
  { value: 'pct', label: 'Pacote (pct)' },
  { value: 'gf', label: 'Garrafa (gf)' },
  { value: 'bdj', label: 'Bandeja (bdj)' },
  { value: 'pc', label: 'Peça (pç)' },
] as const;

export const STOCK_MOVEMENT_LABELS: Record<string, string> = {
  ENTRADA: 'Entrada Manual',
  SAIDA: 'Saída Manual',
  AJUSTE: 'Ajuste de Estoque',
  VENDA: 'Venda PDV',
  CANCELAMENTO_VENDA: 'Estorno de Venda',
  PERDA: 'Perda / Descarte',
  COMPRA: 'Recebimento de Compra',
  INVENTARIO: 'Acerto de Inventário',
};

export const DEFAULT_PAYMENT_METHODS = [
  { id: 'dinheiro', name: 'Dinheiro', type: 'DINHEIRO', enabled: true, feePct: 0, settlementDays: 0 },
  { id: 'pix', name: 'PIX', type: 'PIX', enabled: true, feePct: 0, settlementDays: 0 },
  { id: 'debito', name: 'Cartão de Débito', type: 'DEBITO', enabled: true, feePct: 1.49, settlementDays: 1 },
  { id: 'credito', name: 'Cartão de Crédito', type: 'CREDITO', enabled: true, feePct: 2.99, settlementDays: 30 },
  { id: 'vr', name: 'Vale Alimentação / Refeição', type: 'OUTRO', enabled: true, feePct: 3.5, settlementDays: 30 },
  { id: 'crediario', name: 'Crediário / A Prazo', type: 'PRAZO', enabled: true, feePct: 0, settlementDays: 15 },
];

export const DEFAULT_BRANDING = {
  appName: 'Empório Muniz',
  tagline: 'ERP & CRM Gourmet',
  loginDescription:
    'Plataforma integrada de gestão ERP & CRM para empórios, adegas e mercearias artesanais.',
  logoUrl: null as string | null,
  primaryColor: '#244B36',
  secondaryColor: '#71865A',
  backgroundColor: '#F5F0E6',
  surfaceColor: '#FFFFFF',
  mutedColor: '#F1F2EF',
  textColor: '#303630',
};

export const BRAND_THEME_PRESETS = [
  {
    id: 'emporio-classico',
    name: 'Empório Clássico',
    primaryColor: '#244B36',
    secondaryColor: '#71865A',
    backgroundColor: '#F5F0E6',
    surfaceColor: '#FFFFFF',
    mutedColor: '#F1F2EF',
    textColor: '#303630',
  },
  {
    id: 'adega-bistro',
    name: 'Adega & Bistrô',
    primaryColor: '#5C1D2E',
    secondaryColor: '#9C6B4E',
    backgroundColor: '#FAF5F0',
    surfaceColor: '#FFFFFF',
    mutedColor: '#F3ECE6',
    textColor: '#2D2426',
  },
  {
    id: 'cafe-torrefacao',
    name: 'Café & Torrefação',
    primaryColor: '#3E2723',
    secondaryColor: '#A1683A',
    backgroundColor: '#F7F1E8',
    surfaceColor: '#FFFFFF',
    mutedColor: '#EFE8DF',
    textColor: '#2B211E',
  },
  {
    id: 'mercado-organico',
    name: 'Mercado Orgânico',
    primaryColor: '#1E4D3B',
    secondaryColor: '#4E9F6E',
    backgroundColor: '#F2F7F4',
    surfaceColor: '#FFFFFF',
    mutedColor: '#E9F1EC',
    textColor: '#1F2D27',
  },
  {
    id: 'corporativo-azul',
    name: 'Corporativo Navy',
    primaryColor: '#1E3A5F',
    secondaryColor: '#4A7C9B',
    backgroundColor: '#F4F6F8',
    surfaceColor: '#FFFFFF',
    mutedColor: '#EBF0F4',
    textColor: '#1F2933',
  },
] as const;

# Arquitetura de Perfis, Cadastro e Layouts — PaiPra TodaHora

## 1. Visão Geral

Este documento descreve a padronização dos fluxos de cadastro, autenticação e roteamento por perfil no ecossistema **PaiPra TodaHora** (Backend Node.js/MongoDB e Frontend Angular 18+ com Ionic 7+).

A plataforma opera com múltiplos perfis de acesso, cada um com sua interface, permissões e experiência de navegação dedicada.

---

## 2. Perfis de Usuário do Sistema

| Perfil | Identificador (`type`) | Papel Padrão (`role`) | Rota Raiz | Interface / Layout |
| :--- | :--- | :--- | :--- | :--- |
| **Cliente** | `user` | `customer` | `/customer/home` | **`customer-layout`** (`ion-tabs` inferior) |
| **Profissional** | `collaborator` | `technician` | `/collaborator/dashboard` | **`collaborator-layout`** (Área do Profissional) |
| **Empresa Parceira** | `company_owner` | `owner` | `/company/dashboard` | **`company-layout`** (Painel do Lojista) |
| **Super Admin** | `super_admin` | `root` | `/super-admin/super-dashboard` | **`super-layout`** (Painel Administrativo Geral) |

---

## 3. Fluxo de Cadastro Unificado (`/signup`)

A tela de criação de conta (`src/app/pages/login/signup/signup.page.html`) possui um seletor visual em abas (`ion-segment`) com três perfis disponíveis:

```mermaid
flowchart TD
    A["Tela /signup"] --> B{"Seletor ion-segment"}
    B -->|Cliente| C["Cliente (CPF)"]
    B -->|Profissional| D["Profissional (Autônomo)"]
    B -->|Empresa| E["Empresa Parceira (CNPJ)"]
    
    C --> F["Payload: type='user'<br/>Nome, CPF, Tel, Email, Senha"]
    D --> G["Payload: type='collaborator', role='technician'<br/>Nome, CPF, Especialidade, Tel, Email, Senha"]
    E --> H["Payload: type='company_owner'<br/>Empresa, CNPJ, Dono, Tel, Email, Senha"]
    
    F --> I["POST /users/signup"]
    G --> I
    H --> J["POST /users/signup-company"]
    
    I --> K["authService.redirect(type)"]
    J --> K
    
    K -->|user| L["/customer (customer-layout)"]
    K -->|collaborator| M["/collaborator (Área do Profissional)"]
    K -->|company_owner| N["/company (Painel da Empresa)"]
```

### 3.1. Campos Coletados por Perfil

1. **Cliente (`user`)**:
   - Nome Completo (`name`)
   - CPF (`cpf`)
   - E-mail (`email`)
   - Telefone / WhatsApp (`phone`)
   - Senha e Confirmação de Senha
   - Aceite LGPD (`privacy_consent`)

2. **Profissional (`collaborator`)**:
   - Nome Completo (`name`)
   - CPF (`cpf`)
   - Especialidade Principal (`specialty` — ex: Elétrica, Hidráulica, Climatização, Pintura)
   - E-mail (`email`)
   - Telefone / WhatsApp (`phone`)
   - Senha e Confirmação de Senha
   - Aceite LGPD (`privacy_consent`)
   - *Backend salva automaticamente*: `role: 'technician'`, `technician_profile: { specialties: [specialty], is_available_now: true }`

3. **Empresa (`company`)**:
   - Razão Social / Nome Fantasia (`company_name`)
   - CNPJ com máscara e validação (`cnpj`)
   - Nome do Responsável (`owner_name`)
   - E-mail (`email`)
   - Telefone / WhatsApp (`phone`)
   - Senha e Confirmação de Senha
   - Aceite LGPD (`privacy_consent`)

---

## 4. Estrutura de Telas e Navegação

### 4.1. Área do Cliente (`/customer`)
- **Layout Obrigatório**: `CustomerLayoutPage` (`src/app/pages/customer/customer-layout`).
- **Navegação**: Abas inferiores fixas (`ion-tabs`) otimizadas para uso móvel:
  - 🏠 **Início** (`/customer/home`): Catálogo de serviços técnicos em cards justificados, barra de endereço clicável e widget de ordens ao vivo.
  - 🧾 **Serviços** (`/customer/orders`): Lista de chamados solicitados com contador de status.
  - 📅 **Calendário** (`/customer/calendario`): Agenda de agendamentos técnicos.
  - 👤 **Perfil** (`/customer/profile`): Dados cadastrais, endereços e logout.

### 4.2. Área do Profissional (`/collaborator`)
- **Layout**: `CollaboratorLayoutPage` (`src/app/pages/collaborator/collaborator-layout`).
- **Navegação**: Menu lateral responsivo com título **"Área do Profissional"**:
  - 📊 **Dashboard** (`/collaborator/dashboard`): Métricas de atendimentos, visitas concluídas e relatórios.
  - 📋 **Chamados / Visitas** (`/collaborator/orders`): Ordens de serviço atribuídas ao prestador.
  - 📅 **Agenda 365** (`/collaborator/agenda`): Grade horária e roteiro diário.
  - 👤 **Meu Perfil** (`/collaborator/profile`): Especialidades e dados do técnico.
  - ❓ **Ajuda** (`/collaborator/help`): Base de conhecimento e suporte.

### 4.3. Painel Administrativo Super Admin (`/super-admin`)
- **Layout**: `SuperLayoutPage` (`src/app/pages/super/super-layout`).
- **Navegação**: Controle global da plataforma:
  - 📈 **Super Dashboard**: Faturamento geral, comissões retidas, chamados ativos e métricas da rede.
  - 🏢 **Empresas**: Gestão de empresas parceiras, assinaturas SaaS e faturas.
  - 👷 **Prestadores / Equipe**: Aprovação e credenciamento de colaboradores técnicos.
  - ⚙️ **Configurações**: Parâmetros globais, gateways de pagamento e tema visual.

---

## 5. Implementação Técnica

### 5.1. Backend (`UserController.ts`)
O método `signup` foi atualizado para receber e persistir o perfil técnico:
```typescript
const data = {
    email,
    verification_token,
    verification_token_time: Date.now() + new Utils().MAX_TOKEN_TIME,
    cpf: req.body.cpf || null,
    phone,
    password: hash,
    name,
    type: type || 'user',
    role: req.body.role || (type === 'collaborator' ? 'technician' : undefined),
    status: status || 'active',
    fcm_token: fcm_token || null,
    technician_profile: req.body.technician_profile || undefined,
    privacy_consent
};
```

### 5.2. Frontend (`auth.service.ts`)
O redirecionamento pós-autenticação direciona cada perfil para seu respectivo layout:
```typescript
private getRedirectUrl(role?: string): UrlTree {
  let url: string | null = null;

  if (role === Strings.USER_TYPE) url = Strings.TABS; // /customer
  else if (role === Strings.ADMIN_TYPE || role === Strings.COMPANY_OWNER_TYPE) url = Strings.ADMIN; // /company
  else if (role === Strings.SUPER_TYPE || role === 'super_staff') url = Strings.SUPER_DASHBOARD; // /super-admin/super-dashboard
  else if (role === Strings.COLLABORATOR_TYPE || role === 'collaborator') url = Strings.COLLABORATOR_DASHBOARD; // /collaborator/dashboard

  return url ? this.router.parseUrl(url) : this.router.parseUrl(Strings.LOGIN);
}
```

---

## 6. Histórico de Alterações

- **v1.1 (23/10/2026)**:
  - Adicionada aba "Profissional" no `<ion-segment>` do cadastro (`/signup`).
  - Criado envio de especialidades e atribuição de `type: 'collaborator'` e `role: 'technician'`.
  - Atualizado título do cabeçalho de `CollaboratorLayoutPage` para "Área do Profissional".
  - Preservado estritamente o `customer-layout` com `ion-tabs` para o perfil de cliente.

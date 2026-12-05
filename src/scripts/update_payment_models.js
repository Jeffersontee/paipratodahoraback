const fs = require('fs');

// 1. service.model.ts
const serviceModelPath = 'c:/workspace/workspace_paipratodahora/paipratodahoraback/src/models/service.model.ts';
let serviceModel = fs.readFileSync(serviceModelPath, 'utf8');

if (!serviceModel.includes('technician_percentage')) {
    serviceModel = serviceModel.replace(
        'technician_payout?: number;',
        `technician_payout?: number;\n    technician_percentage?: number;\n    platform_percentage?: number;\n    allow_partial_payment?: boolean;\n    partial_payment_percentage?: number;`
    );
    serviceModel = serviceModel.replace(
        'technician_payout: { type: Number, default: 0 },',
        `technician_payout: { type: Number, default: 0 },\n        technician_percentage: { type: Number, default: 60 },\n        platform_percentage: { type: Number, default: 40 },\n        allow_partial_payment: { type: Boolean, default: true },\n        partial_payment_percentage: { type: Number, default: 30 },`
    );
    fs.writeFileSync(serviceModelPath, serviceModel, 'utf8');
    console.log('service.model.ts updated with 60/40 share and 30% partial payment fields');
}

// 2. serviceorder.model.ts
const soModelPath = 'c:/workspace/workspace_paipratodahora/paipratodahoraback/src/models/serviceorder.model.ts';
let soModel = fs.readFileSync(soModelPath, 'utf8');

if (!soModel.includes('payment_mode')) {
    // Na interface IServiceOrder
    const interfaceTarget = 'contract_type?: \'subscription\' | \'avulso\';';
    const interfaceInsertion = `contract_type?: 'subscription' | 'avulso';\n    payment_mode?: 'FULL' | 'PARTIAL_30';\n    payment_method?: 'PIX' | 'CREDIT_CARD' | 'DEBIT_CARD' | 'CASH';\n    payment_status?: 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED';\n    deposit_amount?: number;\n    remaining_amount?: number;\n    card_fee_rate?: number;\n    card_fee_amount?: number;\n    total_charged?: number;\n    platform_fee?: number;\n    technician_fee?: number;`;
    
    soModel = soModel.replace(interfaceTarget, interfaceInsertion);

    // No schema
    const schemaTarget = "contract_type: { type: String, enum: ['subscription', 'avulso'], default: 'avulso' },";
    const schemaInsertion = `contract_type: { type: String, enum: ['subscription', 'avulso'], default: 'avulso' },\n        payment_mode: { type: String, enum: ['FULL', 'PARTIAL_30'], default: 'FULL' },\n        payment_method: { type: String, enum: ['PIX', 'CREDIT_CARD', 'DEBIT_CARD', 'CASH'], default: 'PIX' },\n        payment_status: { type: String, enum: ['PENDING', 'PARTIALLY_PAID', 'PAID', 'REFUNDED'], default: 'PENDING' },\n        deposit_amount: { type: Number, default: 0 },\n        remaining_amount: { type: Number, default: 0 },\n        card_fee_rate: { type: Number, default: 0.0399 },\n        card_fee_amount: { type: Number, default: 0 },\n        total_charged: { type: Number, default: 0 },\n        platform_fee: { type: Number, default: 0 },\n        technician_fee: { type: Number, default: 0 },`;

    if (soModel.includes(schemaTarget)) {
        soModel = soModel.replace(schemaTarget, schemaInsertion);
    } else {
        // Fallback para procurar contract_type no schema
        soModel = soModel.replace(
            "contract_type: { type: String",
            "payment_mode: { type: String, default: 'FULL' },\n        payment_method: { type: String, default: 'PIX' },\n        deposit_amount: { type: Number, default: 0 },\n        remaining_amount: { type: Number, default: 0 },\n        card_fee_amount: { type: Number, default: 0 },\n        total_charged: { type: Number, default: 0 },\n        contract_type: { type: String"
        );
    }

    fs.writeFileSync(soModelPath, soModel, 'utf8');
    console.log('serviceorder.model.ts updated with payment fields');
}


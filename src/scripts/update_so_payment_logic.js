const fs = require('fs');

// 1. ServiceController.ts: aplicar regra 60/40 se payout não for fornecido
const servControllerPath = 'c:/workspace/workspace_paipratodahora/paipratodahoraback/src/controllers/ServiceController.ts';
let servController = fs.readFileSync(servControllerPath, 'utf8');

const servCreateOld = "technician_payout: Number(technician_payout) || 0,";
const servCreateNew = "technician_payout: (technician_payout !== undefined && technician_payout !== null && technician_payout !== '') ? Number(technician_payout) : Math.round(Number(price || 0) * 0.60 * 100) / 100,";

if (servController.includes(servCreateOld)) {
    servController = servController.replaceAll(servCreateOld, servCreateNew);
    fs.writeFileSync(servControllerPath, servController, 'utf8');
    console.log('ServiceController.ts updated with 60/40 default logic');
}

// 2. ServiceOrderController.ts: cálculo de 60/40, sinal 30% e taxa de cartão
const soControllerPath = 'c:/workspace/workspace_paipratodahora/paipratodahoraback/src/controllers/ServiceOrderController.ts';
let soController = fs.readFileSync(soControllerPath, 'utf8');

const targetBeforeOrder = "const syncedNotes = (observations || notes || '').toString().trim();";
const calculationCode = `const syncedNotes = (observations || notes || '').toString().trim();

            const numClientPrice = Number(client_price) || 0;
            let finalTechPrice = Number(technician_price);
            if (!finalTechPrice || isNaN(finalTechPrice) || finalTechPrice <= 0) {
                finalTechPrice = Math.round(numClientPrice * 0.60 * 100) / 100;
            }
            const platformShare = Math.round(numClientPrice * 0.40 * 100) / 100;

            const paymentMode = req.body.payment_mode === 'PARTIAL_30' ? 'PARTIAL_30' : 'FULL';
            const paymentMethod = req.body.payment_method || 'PIX';

            let depositAmount = numClientPrice;
            let remainingAmount = 0;
            if (paymentMode === 'PARTIAL_30') {
                depositAmount = Math.round(numClientPrice * 0.30 * 100) / 100;
                remainingAmount = Math.round((numClientPrice - depositAmount) * 100) / 100;
            }

            let cardFeeAmount = 0;
            const cardFeeRate = Number(req.body.card_fee_rate) || 0.0399;
            if (paymentMethod === 'CREDIT_CARD' || paymentMethod === 'DEBIT_CARD') {
                cardFeeAmount = Math.round(depositAmount * cardFeeRate * 100) / 100;
            }
            const totalCharged = Math.round((depositAmount + cardFeeAmount) * 100) / 100;`;

if (!soController.includes('const numClientPrice = Number(client_price) || 0;')) {
    soController = soController.replace(targetBeforeOrder, calculationCode);

    // Ajusta o objeto da ordem
    soController = soController.replace(
        "client_price: Number(client_price) || 0,\n                client_price_addition: Number(client_price_addition) || 0,\n                technician_price: Number(technician_price) || 0,",
        `client_price: numClientPrice,\n                client_price_addition: Number(client_price_addition) || 0,\n                technician_price: finalTechPrice,\n                payment_mode: paymentMode,\n                payment_method: paymentMethod,\n                deposit_amount: depositAmount,\n                remaining_amount: remainingAmount,\n                card_fee_rate: cardFeeRate,\n                card_fee_amount: cardFeeAmount,\n                total_charged: totalCharged,\n                platform_fee: platformShare,\n                technician_fee: finalTechPrice,`
    );

    fs.writeFileSync(soControllerPath, soController, 'utf8');
    console.log('ServiceOrderController.ts updated with payment and share calculation');
}


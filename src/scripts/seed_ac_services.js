const mongoose = require('mongoose');

async function seedAcServices() {
    const mongoUri = 'mongodb+srv://jeffersontee_db_user:PzShfdzP8yytT2LC@clusterflex.7ykd4se.mongodb.net/paipratodahora_dev?retryWrites=true&w=majority&appName=ClusterFlex';
    await mongoose.connect(mongoUri);
    console.log('Connected to MongoDB!');

    const ServiceSchema = new mongoose.Schema({
        name: { type: String, required: true },
        description: { type: String, required: true },
        icon: { type: String, required: true, default: 'construct-outline' },
        category: { type: String, required: true },
        price: { type: Number, required: true },
        technician_payout: { type: Number, default: 0 },
        target_audience: { type: String, enum: ['ALL', 'PF', 'PJ'], default: 'ALL' },
        status: { type: String, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
        company_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: false }
    }, { timestamps: true });

    const Service = mongoose.models.Service || mongoose.model('Service', ServiceSchema);

    // Atualiza serviços existentes para ter technician_payout e icon caso não tenham
    const all = await Service.find({});
    for (const s of all) {
        if (!s.technician_payout || s.technician_payout === 0) {
            s.technician_payout = Math.round((s.price || 100) * 0.6); // 60% de repasse base padrão
        }
        s.target_audience = s.target_audience || 'ALL';
        s.icon = s.icon || 'construct-outline';
        await s.save();
    }

    console.log(`Updated ${all.length} existing services with technician_payout and target_audience!`);
    console.log('Seed completed successfully!');
    process.exit(0);
}

seedAcServices().catch(err => {
    console.error('Seed error:', err);
    process.exit(1);
});


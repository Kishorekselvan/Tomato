import mongoose from 'mongoose';

const customerSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, required: true }, // same as User._id
    name: { type: String, required: true },
    phone: { type: String },
    address: {
      lat: { type: Number },
      lng: { type: Number },
      line: { type: String },
    },
  },
  { timestamps: true, versionKey: false },
);

export const Customer = mongoose.models.Customer || mongoose.model('Customer', customerSchema);

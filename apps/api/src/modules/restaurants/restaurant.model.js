import mongoose from 'mongoose';

const menuItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    available: { type: Boolean, default: true },
  },
  { _id: true },
);

const restaurantSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, required: true }, // same as User._id
    name: { type: String, required: true },
    location: {
      lat: { type: Number, required: true },
      lng: { type: Number, required: true },
    },
    address: { type: String },
    avgPrepMinutes: { type: Number, default: 15, min: 1 },
    isOpen: { type: Boolean, default: true },
    /**
     * When true the restaurant accepts client-priced line items that are not on its
     * menu (used by evaluation/benchmark actors). Regular restaurants price from menu.
     */
    acceptsOpenItems: { type: Boolean, default: false },
    menu: { type: [menuItemSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);

restaurantSchema.index({ isOpen: 1 });

export const Restaurant = mongoose.models.Restaurant || mongoose.model('Restaurant', restaurantSchema);

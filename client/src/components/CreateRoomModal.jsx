import { useEffect, useRef, useState } from "react";
import { Copy, X } from "lucide-react";
import { api } from "../api";

const floors = ["Ground Floor", "1st Floor", "2nd Floor", "3rd Floor", "4th Floor", "5th Floor"];
const bhkSizes = ["1 RK", "1 BHK", "2 BHK", "3 BHK", "4 BHK", "Studio", "Shared"];
const furnishingOptions = ["Unfurnished", "Semi-Furnished", "Fully Furnished"];
const amenitiesOptions = ["Wi-Fi", "Power Backup", "Parking", "RO Water", "Geyser", "AC"];
const NEW_PROPERTY = "__new_property__";

export default function CreateRoomModal({ open, onClose, properties, onCreated, flatToEdit = null }) {
  const [form, setForm] = useState({
    propertyId: NEW_PROPERTY,
    name: "",
    floor: "1st Floor",
    bhkSize: "2 BHK",
    areaSqFt: "",
    furnishing: "Semi-Furnished",
    monthlyRent: "",
    securityDeposit: "",
    meterNumber: "",
    amenities: [],
    notes: "",
    dailyLateFee: "0",
    gracePeriodDays: "0",
    isPublishedToMarketplace: true
  });
  const [propertyForm, setPropertyForm] = useState({
    title: "",
    address: "",
    city: "Prayagraj",
    pincode: "",
    totalFloors: ""
  });
  const [error, setError] = useState("");
  const [created, setCreated] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);

  useEffect(() => {
    if (open) {
      submitLock.current = false;
      setSubmitting(false);
      setCreated(null);
      setError("");
      setForm(flatToEdit ? {
        propertyId: flatToEdit.propertyId,
        name: flatToEdit.name || "",
        floor: flatToEdit.floor || "1st Floor",
        bhkSize: flatToEdit.bhkSize || "2 BHK",
        areaSqFt: flatToEdit.areaSqFt ? String(flatToEdit.areaSqFt) : "",
        furnishing: flatToEdit.furnishing || "Semi-Furnished",
        monthlyRent: String(flatToEdit.monthlyRent ?? ""),
        securityDeposit: String(flatToEdit.securityDeposit ?? ""),
        meterNumber: flatToEdit.meterNumber || "",
        amenities: Array.isArray(flatToEdit.amenities) ? flatToEdit.amenities : [],
        notes: flatToEdit.notes || "",
        dailyLateFee: String(flatToEdit.dailyLateFee ?? 0),
        gracePeriodDays: String(flatToEdit.gracePeriodDays ?? 0),
        isPublishedToMarketplace: flatToEdit.isPublishedToMarketplace !== false
      } : {
        propertyId: properties[0]?.id || NEW_PROPERTY,
        name: "",
        floor: "1st Floor",
        bhkSize: "2 BHK",
        areaSqFt: "",
        furnishing: "Semi-Furnished",
        monthlyRent: "",
        securityDeposit: "",
        meterNumber: "",
        amenities: [],
        notes: "",
        dailyLateFee: "0",
        gracePeriodDays: "0",
        isPublishedToMarketplace: true
      });
      setPropertyForm({ title: "", address: "", city: "Prayagraj", pincode: "", totalFloors: "" });
    }
  }, [open, flatToEdit?.id]);

  if (!open) return null;

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function toggleAmenity(value) {
    setForm((current) => ({
      ...current,
      amenities: current.amenities.includes(value)
        ? current.amenities.filter((item) => item !== value)
        : [...current.amenities, value]
    }));
  }

  function updateProperty(field, value) {
    setPropertyForm((current) => ({ ...current, [field]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    if (submitLock.current) return;
    submitLock.current = true;
    setSubmitting(true);
    setError("");
    try {
      const roomFields = {
        ...form,
        areaSqFt: form.areaSqFt ? Number(form.areaSqFt) : undefined,
        monthlyRent: Number(form.monthlyRent),
        securityDeposit: form.securityDeposit ? Number(form.securityDeposit) : 0,
        dailyLateFee: Number(form.dailyLateFee || 0),
        gracePeriodDays: Number(form.gracePeriodDays || 0)
      };
      if (flatToEdit) {
        const response = await api(`/landlord/rooms/${flatToEdit.id}`, {
          method: "PATCH",
          body: JSON.stringify(roomFields)
        });
        setCreated({ ...response.room, updated: true });
        onCreated();
        return;
      }

      let propertyId = form.propertyId;
      if (propertyId === NEW_PROPERTY) {
        const propertyResponse = await api("/landlord/properties", {
          method: "POST",
          body: JSON.stringify({
            ...propertyForm,
            totalFloors: propertyForm.totalFloors ? Number(propertyForm.totalFloors) : undefined
          })
        });
        propertyId = propertyResponse.property.id;
        setForm((current) => ({ ...current, propertyId }));
      }

      const response = await api("/landlord/rooms", {
        method: "POST",
        body: JSON.stringify({
          ...roomFields,
          propertyId,
        })
      });
      setCreated(response.room);
      onCreated();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  async function copyCode() {
    await navigator.clipboard?.writeText(created.roomCode);
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-panel room-modal">
        <div className="modal-header">
          <div><span className="eyebrow">{flatToEdit ? "Update rental unit" : "New rental unit"}</span><h2>{flatToEdit ? "Edit Room / Flat" : "Create Room / Flat"}</h2></div>
          <button className="icon-close" type="button" onClick={onClose} aria-label="Close" disabled={submitting}><X size={20} /></button>
        </div>
        {created ? (
          <div className="created-room">
            <span className="status-pill paid">{created.updated ? "Flat updated" : "Room created"}</span>
            <h3>{created.name}</h3>
            {!created.updated && <p>Member Capacity: <strong>Unlimited</strong></p>}
            <div className="room-code-box"><span>{created.roomCode}</span><button type="button" onClick={copyCode}><Copy size={16} /> Copy</button></div>
            <button className="primary-button" type="button" onClick={onClose}>Done</button>
          </div>
        ) : (
          <form onSubmit={submit} className="room-form">
            {error && <div className="alert" role="alert">{error}</div>}
            <label>Apartment / Building
              <select value={form.propertyId} disabled={Boolean(flatToEdit)} onChange={(event) => update("propertyId", event.target.value)}>
                {properties.map((property) => <option value={property.id} key={property.id}>{property.title}</option>)}
                <option value={NEW_PROPERTY}>+ Create a new apartment / building</option>
              </select>
            </label>
            {form.propertyId === NEW_PROPERTY && (
              <fieldset className="property-fields">
                <legend>New apartment / building details</legend>
                <div className="form-grid">
                  <label>Apartment / Building Name<input value={propertyForm.title} onChange={(event) => updateProperty("title", event.target.value)} placeholder="GreenView Apartments" required /></label>
                  <label>Address<input value={propertyForm.address} onChange={(event) => updateProperty("address", event.target.value)} placeholder="Street, locality, area" required /></label>
                  <label>City<input value={propertyForm.city} onChange={(event) => updateProperty("city", event.target.value)} required /></label>
                  <label>PIN Code<input value={propertyForm.pincode} onChange={(event) => updateProperty("pincode", event.target.value)} /></label>
                  <label>Total Floors<input type="number" min="1" value={propertyForm.totalFloors} onChange={(event) => updateProperty("totalFloors", event.target.value)} /></label>
                </div>
              </fieldset>
            )}
            <div className="form-grid">
              <label>Room / Flat Name<input value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="Flat 4" required /></label>
              <label>Floor<select value={form.floor} onChange={(event) => update("floor", event.target.value)}>{floors.map((floor) => <option key={floor}>{floor}</option>)}</select></label>
              <label>BHK Size<select value={form.bhkSize} onChange={(event) => update("bhkSize", event.target.value)}>{bhkSizes.map((size) => <option key={size}>{size}</option>)}</select></label>
              <label>Area (sq. ft.)<input type="number" min="1" value={form.areaSqFt} onChange={(event) => update("areaSqFt", event.target.value)} /></label>
              <label>Furnishing<select value={form.furnishing} onChange={(event) => update("furnishing", event.target.value)}>{furnishingOptions.map((item) => <option key={item}>{item}</option>)}</select></label>
              <label>Monthly Rent (₹)<input type="number" min="1" value={form.monthlyRent} onChange={(event) => update("monthlyRent", event.target.value)} required /></label>
              <label>Security Deposit (₹)<input type="number" min="0" value={form.securityDeposit} onChange={(event) => update("securityDeposit", event.target.value)} /></label>
              <label>Electricity Meter Number<input value={form.meterNumber} onChange={(event) => update("meterNumber", event.target.value)} /></label>
              <label>Daily Late Fee (₹ / day)<input type="number" min="0" step="0.01" value={form.dailyLateFee} onChange={(event) => update("dailyLateFee", event.target.value)} /></label>
              <label>Grace Period (days)<input type="number" min="0" step="1" value={form.gracePeriodDays} onChange={(event) => update("gracePeriodDays", event.target.value)} /></label>
            </div>
            <fieldset>
              <legend>Amenities</legend>
              <div className="chip-list">
                {amenitiesOptions.map((amenity) => (
                  <button className={form.amenities.includes(amenity) ? "chip active" : "chip"} type="button" key={amenity} onClick={() => toggleAmenity(amenity)}>{amenity}</button>
                ))}
              </div>
            </fieldset>
            <label>Additional Notes<textarea value={form.notes} onChange={(event) => update("notes", event.target.value)} /></label>
            <label className="checkbox-label"><input type="checkbox" checked={form.isPublishedToMarketplace} onChange={(event) => update("isPublishedToMarketplace", event.target.checked)} /> Publish this flat on the marketplace</label>
            <p className="capacity-note">Member Capacity: Unlimited (approve any number of members)</p>
            <button className="primary-button" type="submit" disabled={submitting}>
              {submitting ? "Saving…" : flatToEdit ? "Save Flat Changes" : "Create Room"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

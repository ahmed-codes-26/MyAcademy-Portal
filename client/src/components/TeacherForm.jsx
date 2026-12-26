import { useState, useEffect } from 'react';
import subjects from '../../subjects.json';
import { X, Eye, EyeOff } from 'lucide-react';

export default function TeacherForm({ teacher, onSubmit, onClose }) {
  const isEditing = !!teacher;
  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    batchName: '',
    subjects: [],
    canRecordFees: false,
    password: '',
  });
  const [allSubjects, setAllSubjects] = useState(!teacher?.subjects?.length);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (teacher) {
      setForm({
        name: teacher.name || '',
        phone: teacher.phone || '',
        email: teacher.email || '',
        batchName: teacher.batchName || '',
        subjects: teacher.subjects || [],
        canRecordFees: Boolean(teacher.canRecordFees),
        password: '',
      });
    }
  }, [teacher]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = { ...form, subjects: allSubjects ? [] : form.subjects };
      if (isEditing && !payload.password) {
        delete payload.password;
      }
      await onSubmit(payload);
      onClose();
    } catch {
      // Error handled by parent
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-enter" onClick={onClose} />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg modal-enter max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">
            {isEditing ? 'Edit Teacher' : 'Add New Teacher'}
          </h2>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Name */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              name="name"
              value={form.name}
              onChange={handleChange}
              required
              placeholder="Enter teacher name"
              className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition-colors"
            />
          </div>

          {/* Email */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Email <span className="text-red-500">*</span>
            </label>
            <input
              type="email"
              name="email"
              value={form.email}
              onChange={handleChange}
              required
              placeholder="teacher@example.com"
              className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition-colors"
            />
          </div>

          {/* Phone and Batch — side by side */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Phone <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                name="phone"
                value={form.phone}
                onChange={handleChange}
                required
                placeholder="03XX-XXXXXXX"
                className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition-colors"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Batch Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                name="batchName"
                value={form.batchName}
                onChange={handleChange}
                required
                placeholder="e.g. Batch A"
                className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition-colors"
              />
            </div>
          </div>

          <fieldset className="rounded-xl border border-slate-200 p-3">
            <legend className="px-1 text-sm font-semibold text-slate-800">Teaching subjects</legend>
            <p className="mb-3 text-xs text-slate-500">Applies to study material uploads. Attendance stays batch-based.</p>
            <label className="flex gap-2 items-center text-sm font-semibold">
              <input type="checkbox" checked={allSubjects} className="accent-amber-600"
                onChange={e => setAllSubjects(e.target.checked)} />
              All subjects
            </label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {subjects.map(subject => (
                <label key={subject} className="flex gap-2 items-center text-sm text-slate-700">
                  <input type="checkbox" className="accent-amber-600" checked={!allSubjects && form.subjects.includes(subject)}
                    onChange={e => {
                      setAllSubjects(false);
                      setForm({ ...form, subjects: allSubjects ? [subject] : e.target.checked
                        ? [...form.subjects, subject] : form.subjects.filter(item => item !== subject) });
                    }} />
                  {subject}
                </label>
              ))}
            </div>
            {!allSubjects && !form.subjects.length && <p className="mt-2 text-xs text-amber-800">Select at least one subject or choose All subjects.</p>}
          </fieldset>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input type="checkbox" className="accent-amber-600" checked={form.canRecordFees}
              onChange={e => setForm({ ...form, canRecordFees: e.target.checked })} />
            Allow this teacher to view fees and record payments
          </label>

          {/* Password */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              {isEditing ? 'Temporary password' : 'Password'} {isEditing ? <span className="text-slate-400 font-normal normal-case">(24 hours, leave blank to keep current)</span> : <span className="text-red-500">*</span>}
            </label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                name="password"
                value={form.password}
                onChange={handleChange}
                required={!isEditing}
                minLength={8}
                placeholder={isEditing ? "Enter new password to change" : "Enter password (min 8 characters)"}
                className="w-full pl-3 pr-10 py-2.5 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none p-0.5 rounded transition-colors"
                title={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || (!allSubjects && !form.subjects.length)}
              className="px-6 py-2.5 text-sm font-semibold text-white bg-amber-500 hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors"
            >
              {submitting ? 'Saving...' : isEditing ? 'Update Teacher' : 'Add Teacher'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

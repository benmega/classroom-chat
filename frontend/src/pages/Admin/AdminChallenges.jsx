import React, { useState, useEffect, useMemo, useRef } from 'react';
import { FileUp, Save, Info, Database, Folder, ArrowLeft, Plus, X, GripVertical, ChevronUp, ChevronDown } from 'lucide-react';
import client from '../../api/client';
import { showConfirm } from '../../utils/confirm';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../utils/apiError';
import './AdminChallenges.css';
import Papa from 'papaparse';
import Modal from '../../components/common/Modal';
import { checkCsvShape, cutLeadingBlankLines, numberedCsvRows } from '../../utils/csvRows';
import { getCourseHeaderImage } from '../../constants/courseImages';

// A challenge can be worth a fractional number of ducks (such as 1.5); a blank or unreadable cell means the default of 1.
const parseChallengeValue = (raw) => {
    const value = parseFloat(raw);
    return Number.isFinite(value) ? value : 1;
};

// Columns a CSV row may leave off its end; '' and _1 come from a header's trailing commas
const OPTIONAL_COLUMN = /^\s*(description|sequence|domain|difficulty|value|(_\d+)?)\s*$/i;

const DIFFICULTIES = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']];

// Stored difficulties differ in case (the seed capitalises them). The option that matches the stored value
// carries it unchanged, so saving does not rewrite it; a value matching none gets an option of its own.
const difficultyOptions = (stored) => {
    const options = DIFFICULTIES.map(([level, label]) => (
        { value: stored?.toLowerCase() === level ? stored : level, label }
    ));
    if (stored && !options.some(o => o.value === stored)) options.push({ value: stored, label: stored });
    return options;
};

const AdminChallenges = () => {
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [courses, setCourses] = useState([]);
    const [coursesFailed, setCoursesFailed] = useState(false);


    const [selectedCourseId, setSelectedCourseId] = useState(null);


    const [groupedChallenges, setGroupedChallenges] = useState({});
    const [isLoadingList, setIsLoadingList] = useState(true);


    const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
    const [parsedChallenges, setParsedChallenges] = useState([]);
    const [fileName, setFileName] = useState('');
    // Set after an import that skipped rows, so the reasons stay on screen: { message, errors }
    const [bulkResult, setBulkResult] = useState(null);
    // What is wrong with the chosen file, found before anything is sent: { message, errors }
    const [fileProblem, setFileProblem] = useState(null);


    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingChallenge, setEditingChallenge] = useState(null);
    const [modalForm, setModalForm] = useState({
        name: '', slug: '', course_id: '', domain: 'codecombat.com', difficulty: 'medium', value: 1, sequence: '', description: ''
    });


    const [isCourseModalOpen, setIsCourseModalOpen] = useState(false);
    const [courseForm, setCourseForm] = useState({
        id: '', name: '', domain: 'codecombat.com', description: ''
    });


    const dragItem = useRef(null);
    const dragOverItem = useRef(null);
    const dropped = useRef(false);

    // dragend also fires for a cancelled drag, so only a drop onto a row reorders
    const handleSort = async () => {
        const wasDropped = dropped.current;
        dropped.current = false;
        if (!wasDropped || dragItem.current === null || dragOverItem.current === null || dragItem.current === dragOverItem.current) {
            dragItem.current = null;
            dragOverItem.current = null;
            return;
        }
        
        const from = dragItem.current;
        const to = dragOverItem.current;
        dragItem.current = null;
        dragOverItem.current = null;
        await moveChallenge(from, to);
    };

    const moveChallenge = async (from, to) => {
        const items = [...groupedChallenges[selectedCourseId]];
        if (to < 0 || to >= items.length) return;

        const [moved] = items.splice(from, 1);
        items.splice(to, 0, moved);
        const renumbered = items.map((c, index) => ({ ...c, sequence: index + 1 }));
        setGroupedChallenges({ ...groupedChallenges, [selectedCourseId]: renumbered });

        const updates = renumbered.map(({ id, sequence }) => ({ id, sequence }));

        try {
            await client.put('/api/admin/challenges/reorder', { updates });
            // We successfully saved order, no toast to avoid spam
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to save new order'));
            fetchGroupedChallenges();
        }
    };

    useEffect(() => {
        fetchCourses();
        fetchGroupedChallenges();
    }, []);

    const fetchCourses = async () => {
        setCoursesFailed(false);
        try {
            const res = await client.get('/api/admin/crud/courses');
            if (res.data && res.data.data) {
                setCourses(res.data.data);
            }
        } catch (err) {
            console.error("Failed to fetch courses", err);
            setCoursesFailed(true);
        }
    };

    const getCourseName = (id) => {
        const course = courses.find(c => c.id === id);
        return course ? course.name : id;
    };

    const fetchGroupedChallenges = async () => {
        setIsLoadingList(true);
        try {
            const response = await client.get('/api/admin/challenges/all_grouped');
            if (response.data && response.data.data && response.data.data.challenges) {
                setGroupedChallenges(response.data.data.challenges);
            } else if (response.data && response.data.challenges) {
                setGroupedChallenges(response.data.challenges);
            }
        } catch (error) {
            console.error('Fetch challenges error:', error);
            toast.error('Failed to fetch challenges.');
        } finally {
            setIsLoadingList(false);
        }
    };

    const handleFileUpload = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        
        setFileName(file.name);
        setParsedChallenges([]);
        setBulkResult(null);
        setFileProblem(null);
        // So that picking the same file again, once corrected, reads it again
        e.target.value = '';
        
        let headerRow = 1;
        Papa.parse(file, {
            header: true,
            skipEmptyLines: false,
            beforeFirstChunk: (chunk) => {
                const cut = cutLeadingBlankLines(chunk);
                headerRow = cut.headerRow;
                return cut.text;
            },
            complete: (results) => {
                try {
                    checkCsvShape(results, OPTIONAL_COLUMN, headerRow);
                } catch (problem) {
                    setFileProblem({ message: 'File not imported', errors: [problem.message] });
                    return;
                }
                const rows = numberedCsvRows(results.data, headerRow);
                if (rows.length > 0) {
                    const parsed = rows.map(({ row, number }) => {
                        const keys = Object.keys(row);
                        const findKey = (search) => keys.find(k => k.toLowerCase().trim().replace(/ /g, '_') === search || k.toLowerCase().trim() === search);
                        
                        const nameKey = findKey('name');
                        const slugKey = findKey('slug');
                        const descKey = findKey('description');
                        const seqKey = findKey('sequence');
                        const courseKey = findKey('course_id') || findKey('courseid') || findKey('course id');
                        const domainKey = findKey('domain');
                        const diffKey = findKey('difficulty');
                        const valueKey = findKey('value');

                        return {
                            number,
                            name: nameKey ? row[nameKey] : '',
                            slug: slugKey ? row[slugKey] : '',
                            description: descKey ? row[descKey] : '',
                            sequence: seqKey && row[seqKey] ? parseInt(row[seqKey], 10) : null,
                            course_id: courseKey ? row[courseKey] : '',
                            domain: domainKey ? row[domainKey] : 'codecombat.com',
                            difficulty: diffKey ? row[diffKey] : 'medium',
                            value: valueKey ? parseChallengeValue(row[valueKey]) : 1,
                        };
                    });
                    const complete = (c) => c.name && c.slug && c.course_id;
                    const challenges = parsed.filter(complete).map(({ number: _number, ...challenge }) => challenge);
                    const dropped = parsed.filter(c => !complete(c));
                    
                    if (challenges.length === 0) {
                        toast.error("No valid challenges found. Ensure 'Name', 'Slug', and 'Course ID' exist.");
                    } else {
                        setParsedChallenges(challenges);
                        if (dropped.length > 0) {
                            setFileProblem({
                                message: `${dropped.length} ${dropped.length === 1 ? 'row' : 'rows'} skipped: no name, slug or course ID`,
                                errors: dropped.map(c => `Row ${c.number}`)
                            });
                        }
                    }
                } else {
                    toast.error("No valid data found in CSV");
                }
            },
            error: (_error) => {
                toast.error("Error parsing CSV file");
            }
        });
    };

    const handleBulkSubmit = async (e) => {
        e.preventDefault();
        if (parsedChallenges.length === 0) {
            toast.error("Please upload a CSV file with valid challenge data.");
            return;
        }
        setIsSubmitting(true);
        const payload = {
            challenges: parsedChallenges
        };

        try {
            const response = await client.post('/api/admin/challenges/bulk_add', payload);
            if (response.data) {
                const { message, skipped, errors = [] } = response.data.data || {};
                setParsedChallenges([]);
                setFileName('');
                setFileProblem(null);
                if (skipped > 0) {
                    setBulkResult({ message, errors });
                } else {
                    toast.success(message || 'Challenges imported.');
                    setIsBulkModalOpen(false);
                }
                fetchGroupedChallenges();
            }
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to add challenges.'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const openModal = (challenge = null) => {
        setEditingChallenge(challenge);
        if (challenge) {
            setModalForm({
                name: challenge.name || '',
                slug: challenge.slug || '',
                course_id: challenge.course_id || '',
                domain: challenge.domain || 'codecombat.com',
                difficulty: challenge.difficulty || 'medium',
                value: challenge.value ?? 1,
                sequence: challenge.sequence ?? '',
                description: challenge.description || ''
            });
        } else {
            setModalForm({
                name: '', slug: '', course_id: selectedCourseId || '', domain: 'codecombat.com', difficulty: 'medium', value: 1, sequence: '', description: ''
            });
        }
        setIsModalOpen(true);
    };

    const handleModalSubmit = async (e) => {
        e.preventDefault();
        setIsSubmitting(true);
        // A blank sequence is no sequence, not an empty string. The server reads a numeric 0 value as
        // "not given", so the value goes as text to keep a stored 0.
        const payload = { ...modalForm, value: String(modalForm.value), sequence: modalForm.sequence === '' ? null : Number(modalForm.sequence) };
        try {
            if (editingChallenge) {
                const res = await client.put(`/api/admin/challenges/edit/${editingChallenge.id}`, payload);
                toast.success(res.data.data?.message || 'Challenge updated.');
            } else {
                const res = await client.post('/api/admin/challenges/add', payload);
                toast.success(res.data.data?.message || 'Challenge added.');
            }
            setIsModalOpen(false);
            fetchGroupedChallenges();
        } catch (error) {
            toast.error(getErrorMessage(error, 'Action failed.'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (id, name) => {
        if (!await showConfirm(`Are you sure you want to delete challenge "${name}"?`, { title: 'Delete Challenge', destructive: true })) return;
        try {
            const res = await client.delete(`/api/admin/challenges/${id}`);
            toast.success(res.data.data?.message || 'Challenge deleted.');
            fetchGroupedChallenges();
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to delete challenge.'));
        }
    };

    const openCourseModal = () => {
        setCourseForm({ id: '', name: '', domain: 'codecombat.com', description: '' });
        setIsCourseModalOpen(true);
    };

    const handleCourseSubmit = async (e) => {
        e.preventDefault();
        setIsSubmitting(true);
        try {
            const res = await client.post('/api/admin/crud/courses', courseForm);
            toast.success(res.data.message || 'Course added.');
            setIsCourseModalOpen(false);
            fetchCourses();
            setSelectedCourseId(courseForm.id);
        } catch (error) {
            toast.error(getErrorMessage(error, 'Failed to add course.'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const courseIds = useMemo(() => {
        const ids = new Set(courses.map(c => c.id));
        Object.keys(groupedChallenges).forEach(id => ids.add(id));
        return Array.from(ids).sort();
    }, [courses, groupedChallenges]);

    const importNotice = bulkResult || fileProblem;

    return (
        <div className="admin-challenges-page">
            {selectedCourseId === null ? (
                <div className="d-flex justify-end mb-1-5rem">
                    <button className="primary-btn" onClick={openCourseModal}>
                        <Plus size={18} /> Add Course
                    </button>
                </div>
            ) : (
                <div className="d-flex justify-end mb-1-5rem">
                    <div className="d-flex gap-md">
                        <button className="secondary-btn" onClick={() => { setBulkResult(null); setIsBulkModalOpen(true); }}>
                            <FileUp size={18} /> Bulk Import
                        </button>
                        <button className="primary-btn" onClick={() => openModal()}>
                            <Plus size={18} /> Add Challenge
                        </button>
                    </div>
                </div>
            )}

            <div className="card" style={{ padding: '24px' }}>
                {isLoadingList ? (
                    <div className="text-center text-muted py-2rem">Loading challenges...</div>
                ) : coursesFailed && selectedCourseId === null ? (
                    <div className="empty-state text-muted" style={{ width: '100%', textAlign: 'center', padding: '20px' }}>
                        Failed to load courses.{' '}
                        <button type="button" className="secondary-btn" onClick={fetchCourses}>Retry</button>
                    </div>
                ) : courseIds.length === 0 ? (
                    <div className="empty-state text-muted" style={{ width: '100%', textAlign: 'center', padding: '20px' }}>
                        No courses found. Try adding one!
                    </div>
                ) : selectedCourseId === null ? (

                    <div className="courses-grid">
                        {courseIds.map(courseId => {
                            const courseName = getCourseName(courseId);
                            const courseDomain = courses.find(c => c.id === courseId)?.domain;
                            const courseImg = getCourseHeaderImage(courseId, courseName, courseDomain);
                            return (
                                <div
                                    key={courseId}
                                    className="course-card"
                                    onClick={() => setSelectedCourseId(courseId)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            setSelectedCourseId(courseId);
                                        }
                                    }}
                                    role="button"
                                    tabIndex={0}
                                >
                                    <div 
                                        className="course-card-header"
                                        style={{
                                            backgroundImage: courseImg ? `url(${courseImg})` : 'none',
                                            backgroundColor: courseImg ? 'transparent' : 'var(--purple-600)'
                                        }}
                                    >
                                        {!courseImg && <Folder size={48} />}
                                    </div>
                                    <div className="course-card-body">
                                        <div className="course-card-title" title={courseName}>
                                            {courseName}
                                        </div>
                                        <div className="course-card-meta">
                                            {(groupedChallenges[courseId] || []).length} Challenges
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (

                    <div className="course-details-view">
                        <button className="secondary-btn mb-1rem" onClick={() => setSelectedCourseId(null)} style={{ padding: '0.5rem 1rem', display: 'inline-flex', alignItems: 'center', gap: '0.5rem', background: 'var(--bg-secondary)', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', cursor: 'pointer' }}>
                            <ArrowLeft size={16} /> Back to Courses
                        </button>
                        <h2 className="course-details-title">{getCourseName(selectedCourseId)}</h2>
                        
                        {!groupedChallenges[selectedCourseId]?.length && (
                            <div className="empty-state text-muted" style={{ width: '100%', textAlign: 'center', padding: '20px' }}>
                                No challenges in this course yet. Try adding one!
                            </div>
                        )}

                        <div className="challenges-list mt-1rem">
                            {groupedChallenges[selectedCourseId]?.map((c, index) => (
                                // The name button is the keyboard path; the row click is for the mouse
                                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                                <div
                                    key={c.id}
                                    className="challenge-list-item"
                                    draggable
                                    onDragStart={(_e) => { dragItem.current = index; dropped.current = false; }}
                                    onDragEnter={(_e) => { dragOverItem.current = index; }}
                                    onDrop={(_e) => { dropped.current = true; }}
                                    onDragEnd={handleSort}
                                    onDragOver={(e) => e.preventDefault()}
                                    onClick={() => openModal(c)}
                                >
                                    {/* Decorative: the whole row is what drags, and the handle does nothing on its own */}
                                    <div
                                        className="drag-handle"
                                        onClick={(e) => e.stopPropagation()}
                                        aria-hidden="true"
                                    >
                                        <GripVertical size={20} color="var(--text-secondary)" />
                                    </div>
                                    <div className="challenge-list-icon">
                                        <Database size={20} color="var(--purple-600)" />
                                    </div>
                                    <div className="challenge-list-content">
                                        {/* The row click is for the mouse; keyboard users open the editor from the name */}
                                        <button
                                            type="button"
                                            className="challenge-list-title"
                                            title={c.name}
                                            onClick={(e) => { e.stopPropagation(); openModal(c); }}
                                        >
                                            {c.name}
                                        </button>
                                        <div className="challenge-list-desc">
                                            <code>{c.slug}</code>
                                        </div>
                                    </div>
                                    <div className="challenge-list-meta">
                                        Seq: {c.sequence ?? '—'} | Val: {c.value}🦆
                                    </div>
                                    <button
                                        type="button"
                                        className="challenge-list-move-btn challenge-list-up-btn"
                                        onClick={(e) => { e.stopPropagation(); moveChallenge(index, index - 1); }}
                                        disabled={index === 0}
                                        aria-label={`Move challenge ${c.name} up`}
                                    >
                                        <ChevronUp size={18} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        className="challenge-list-move-btn challenge-list-down-btn"
                                        onClick={(e) => { e.stopPropagation(); moveChallenge(index, index + 1); }}
                                        disabled={index === groupedChallenges[selectedCourseId].length - 1}
                                        aria-label={`Move challenge ${c.name} down`}
                                    >
                                        <ChevronDown size={18} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        className="challenge-list-remove-btn"
                                        onClick={(e) => { e.stopPropagation(); handleDelete(c.id, c.name); }}
                                        title="Delete Challenge"
                                        aria-label={`Delete challenge ${c.name}`}
                                    >
                                        <X size={18} aria-hidden="true" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* Bulk Import Modal */}
            <Modal isOpen={isBulkModalOpen} onClose={() => setIsBulkModalOpen(false)} title="Bulk Import Challenges">
                <form onSubmit={handleBulkSubmit} className="admin-form admin-challenge-form">
                    <div className="bulk-import-help">
                        <h4><Info size={16} /> Required CSV Format</h4>
                        <p>Your CSV file must include headers matching the following column names. The import uses these columns to configure each challenge row.</p>
                        <ul>
                            <li><strong>Name</strong>: Display name of the challenge</li>
                            <li><strong>Slug</strong>: Unique identifier</li>
                            <li><strong>Course ID</strong>: Target course (e.g., <code>comp-sci-101</code>)</li>
                        </ul>
                        <p><em>Optional but recommended:</em> <strong>Description</strong>, <strong>Sequence</strong>, <strong>Domain</strong>, <strong>Difficulty</strong>, <strong>Value</strong>.</p>
                    </div>

                    <div className="form-group" style={{ marginTop: '1.5rem' }}>
                        <div className="file-upload-wrapper">
                            <input 
                                type="file" 
                                accept=".csv" 
                                onChange={handleFileUpload}
                                id="csv-upload"
                                className="file-input"
                            />
                            <label htmlFor="csv-upload" className="file-label" style={{ border: '2px dashed var(--border-color)', padding: '2rem', textAlign: 'center', borderRadius: 'var(--radius-md)', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem', background: 'var(--bg-tertiary)' }}>
                                <FileUp size={32} color="var(--text-secondary)" /> 
                                <span style={{ color: 'var(--text-primary)', fontWeight: '500' }}>
                                    {fileName ? fileName : 'Click to select CSV file...'}
                                </span>
                            </label>
                        </div>
                    </div>

                    {importNotice && (
                        <div className="bulk-import-result" role="alert">
                            <p>{importNotice.message}</p>
                            {importNotice.errors.length > 0 && (
                                // A list this long scrolls, so it takes focus for keyboard scrolling
                                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                                <ul tabIndex={0} aria-label="Rejected rows">
                                    {importNotice.errors.map((reason, i) => <li key={i}>{reason}</li>)}
                                </ul>
                            )}
                        </div>
                    )}

                    <div className="modal-actions mt-1-5rem d-flex justify-end gap-md">
                        <button type="button" className="btn-secondary" onClick={() => setIsBulkModalOpen(false)} disabled={isSubmitting}>{bulkResult ? 'Close' : 'Cancel'}</button>
                        <button type="submit" className="btn-primary" disabled={isSubmitting || parsedChallenges.length === 0}>
                            {isSubmitting ? 'Importing...' : `Import ${parsedChallenges.length > 0 ? parsedChallenges.length : ''} Challenges`}
                        </button>
                    </div>
                </form>
            </Modal>

            {/* Single Edit/Add Modal */}
            <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} title={editingChallenge ? 'Edit Challenge' : 'Add Challenge'}>
                <form onSubmit={handleModalSubmit} className="admin-form admin-challenge-form">
                    <div className="form-group">
                        <label htmlFor="modal-name">Challenge Name *</label>
                        <input id="modal-name" type="text" required value={modalForm.name} onChange={e => setModalForm({...modalForm, name: e.target.value})} />
                    </div>
                    <div className="form-group">
                        <label htmlFor="modal-slug">Slug *</label>
                        <input id="modal-slug" type="text" required value={modalForm.slug} onChange={e => setModalForm({...modalForm, slug: e.target.value})} />
                    </div>
                    <div className="form-group">
                        <label htmlFor="modal-course">Course ID *</label>
                        <input id="modal-course" type="text" required value={modalForm.course_id} onChange={e => setModalForm({...modalForm, course_id: e.target.value})} list="modal-course-list" />
                        <datalist id="modal-course-list">
                            {courses.map(course => <option key={course.id} value={course.id}>{course.name}</option>)}
                        </datalist>
                    </div>
                    <div className="form-group">
                        <label htmlFor="modal-domain">Domain</label>
                        <select id="modal-domain" className="admin-select" value={modalForm.domain} onChange={e => setModalForm({...modalForm, domain: e.target.value})}>
                            <option value="codecombat.com">codecombat.com</option>
                            <option value="studio.code.org">studio.code.org</option>
                            <option value="ozaria.com">ozaria.com</option>
                            <option value="3d-modeling">3D Modeling</option>
                            <option value="other">other</option>
                        </select>
                    </div>
                    <div className="form-group flex-row gap-md">
                        <div className="flex-1">
                            <label htmlFor="modal-difficulty">Difficulty</label>
                            <select id="modal-difficulty" className="admin-select" value={modalForm.difficulty} onChange={e => setModalForm({...modalForm, difficulty: e.target.value})}>
                                {difficultyOptions(editingChallenge?.difficulty).map(o => (
                                    <option key={o.value} value={o.value}>{o.label}</option>
                                ))}
                            </select>
                        </div>
                        <div className="flex-1">
                            <label htmlFor="modal-value">Value</label>
                            <input id="modal-value" type="number" required min="0" step="any" value={modalForm.value} onChange={e => setModalForm({...modalForm, value: e.target.value})} />
                        </div>
                        <div className="flex-1">
                            <label htmlFor="modal-sequence">Sequence</label>
                            <input id="modal-sequence" type="number" value={modalForm.sequence} onChange={e => setModalForm({...modalForm, sequence: e.target.value})} />
                        </div>
                    </div>
                    <div className="form-group">
                        <label htmlFor="modal-description">Description</label>
                        <textarea id="modal-description" rows="3" value={modalForm.description} onChange={e => setModalForm({...modalForm, description: e.target.value})} />
                    </div>

                    <div className="modal-actions mt-1-5rem d-flex justify-end gap-md">
                        <button type="button" className="btn-secondary" onClick={() => setIsModalOpen(false)} disabled={isSubmitting}>Cancel</button>
                        <button type="submit" className="btn-primary" disabled={isSubmitting}>
                            {isSubmitting ? 'Saving...' : 'Save Challenge'}
                        </button>
                    </div>
                </form>
            </Modal>

            {/* Add Course Modal */}
            <Modal isOpen={isCourseModalOpen} onClose={() => setIsCourseModalOpen(false)} title="Add Course">
                <form onSubmit={handleCourseSubmit} className="admin-form admin-challenge-form">
                    <div className="form-group">
                        <label htmlFor="course-id">Course ID *</label>
                        <input id="course-id" type="text" required placeholder="e.g. comp-sci-7" value={courseForm.id} onChange={e => setCourseForm({...courseForm, id: e.target.value})} />
                    </div>
                    <div className="form-group">
                        <label htmlFor="course-name">Course Name *</label>
                        <input id="course-name" type="text" required placeholder="e.g. CS 7" value={courseForm.name} onChange={e => setCourseForm({...courseForm, name: e.target.value})} />
                    </div>
                    <div className="form-group">
                        <label htmlFor="course-domain">Domain *</label>
                        <select id="course-domain" className="admin-select" value={courseForm.domain} onChange={e => setCourseForm({...courseForm, domain: e.target.value})}>
                            <option value="codecombat.com">codecombat.com</option>
                            <option value="studio.code.org">studio.code.org</option>
                            <option value="ozaria.com">ozaria.com</option>
                            <option value="3d-modeling">3D Modeling</option>
                            <option value="other">other</option>
                        </select>
                    </div>
                    <div className="form-group">
                        <label htmlFor="course-description">Description</label>
                        <textarea id="course-description" rows="3" value={courseForm.description} onChange={e => setCourseForm({...courseForm, description: e.target.value})} />
                    </div>

                    <div className="modal-actions mt-1-5rem d-flex justify-end gap-md">
                        <button type="button" className="btn-secondary" onClick={() => setIsCourseModalOpen(false)} disabled={isSubmitting}>Cancel</button>
                        <button type="submit" className="btn-primary" disabled={isSubmitting}>
                            {isSubmitting ? 'Saving...' : 'Save Course'}
                        </button>
                    </div>
                </form>
            </Modal>
        </div>
    );
};

export default AdminChallenges;

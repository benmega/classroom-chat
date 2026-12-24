import React, { useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { 
    Search, 
    ChevronLeft, 
    ChevronRight, 
    ArrowUpRight, 
    ArrowDownRight, 
    Download,
    ArrowLeft
} from 'lucide-react';
import client from '../../api/client';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../utils/apiError';
import AdminPageHeader from '../../components/admin/AdminPageHeader';
import './DuckTransactions.css';
import Skeleton, { SkeletonGroup } from '../../components/common/Skeleton';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMediaQuery from '../../hooks/useMediaQuery';
import { timeZoneParams } from '../../utils/timeZone';

const CURRENCIES = ['ducks', 'packets', 'all'];
const CURRENCY_LABELS = { ducks: 'Ducks', packets: 'Packets', all: 'Both' };
const TITLES = { ducks: 'Duck Transactions', packets: 'Packet Transactions', all: 'Transactions' };
const BREAKDOWN_TITLES = { ducks: 'Duck Breakdown', packets: 'Packet Breakdown', all: 'Breakdown' };
const EARNED_SPENT_LABELS = {
    ducks: ['Ducks Earned', 'Ducks Spent'],
    packets: ['Packets Earned', 'Packets Spent'],
    all: ['Earned', 'Spent'],
};
const UNIT_NAMES = { ducks: 'ducks', packets: 'packets', all: 'ducks and packets' };

// A date from the URL counts only if it names a real day; anything else is dropped, so no label claims a filter
const isRealDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

// Packets come in fractions of a packet; ducks are shown as stored
const formatAmount = (amount, currency) => {
    const shown = currency === 'packets' ? Number(amount.toFixed(4)) : amount;
    return `${shown > 0 ? '+' : ''}${shown} ${currency === 'packets' ? '📦' : '🦆'}`;
};

const DuckTransactions = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const isPhone = useMediaQuery('(max-width: 800px)');

    const typeParam = searchParams.get('type') || 'all';
    const pageParam = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const searchParam = searchParams.get('search') || '';
    const dateParam = isRealDate(searchParams.get('date') || '') ? searchParams.get('date') : '';
    const currencyParam = CURRENCIES.includes(searchParams.get('currency')) ? searchParams.get('currency') : 'ducks';
    const [earnedLabel, spentLabel] = EARNED_SPENT_LABELS[currencyParam];
    useDocumentTitle(`${TITLES[currencyParam]} · Admin`);

    const [transactions, setTransactions] = useState([]);
    const [total, setTotal] = useState(0);
    const [pages, setPages] = useState(1);
    const [isLoading, setIsLoading] = useState(true);
    const [isRefreshing] = useState(false);
    const [searchTerm, setSearchTerm] = useState(searchParam);
    // Answers can arrive out of order; only the latest request may fill the table
    const latestRequestRef = useRef(0);

    const fetchTransactions = async (pageVal = pageParam, typeVal = typeParam, searchVal = searchParam, dateVal = dateParam, currencyVal = currencyParam) => {
        const requestId = ++latestRequestRef.current;
        const isLatest = () => requestId === latestRequestRef.current;
        setIsLoading(true);
        try {
            const response = await client.get('/api/admin/transactions', {
                params: {
                    page: pageVal,
                    per_page: 20,
                    type: typeVal,
                    currency: currencyVal,
                    search: searchVal,
                    date: dateVal,
                    ...timeZoneParams()
                }
            });
            if (!isLatest()) return;
            if (response.data.status === 'success') {
                // A page past the end has no rows and no pager, so go to the last one
                const lastPage = Math.max(1, response.data.data.pages || 1);
                if (pageVal > lastPage) {
                    updateParams({ page: String(lastPage) }, { replace: true });
                    return;
                }
                setTransactions(response.data.data.transactions);
                setTotal(response.data.data.total);
                setPages(response.data.data.pages);
            } else {
                toast.error('Failed to load transactions.');
            }
        } catch (error) {
            if (!isLatest()) return;
            console.error('Error fetching transactions:', error);
            toast.error(getErrorMessage(error, 'Failed to load transactions.'));
        } finally {
            if (isLatest()) setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchTransactions(pageParam, typeParam, searchParam, dateParam, currencyParam);
        const latestRequest = latestRequestRef;
        return () => { latestRequest.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pageParam, typeParam, searchParam, dateParam, currencyParam]);

    // A filter change keeps the others and returns to page 1; ducks, the default, stays out of the URL
    const updateParams = (changes, options) => {
        const next = {
            type: typeParam,
            page: '1',
            search: searchParam,
            currency: currencyParam,
            date: dateParam,
            ...changes
        };
        setSearchParams(Object.fromEntries(
            Object.entries(next).filter(([key, value]) => value && !(key === 'currency' && value === 'ducks'))
        ), options);
    };

    const handleSearchSubmit = (e) => {
        e.preventDefault();
        updateParams({ search: searchTerm });
    };

    const handleTypeChange = (newType) => updateParams({ type: newType });

    const handleCurrencyChange = (newCurrency) => updateParams({ currency: newCurrency });

    const handlePageChange = (newPage) => {
        if (newPage >= 1 && newPage <= pages) {
            updateParams({ page: String(newPage) });
        }
    };

    // Clear the date breakdown filter, keeping other filters intact
    const handleClearDate = () => updateParams({ date: '' });

    const formatDateLabel = (isoDate) => {
        if (!isoDate) return '';
        const [year, month, day] = isoDate.split('-').map(Number);
        return new Date(year, month - 1, day).toLocaleDateString(undefined, {
            month: 'long',
            day: 'numeric',
            year: 'numeric'
        });
    };

    const handleExport = async () => {
        try {
            const response = await client.get('/api/admin/export/transactions', {
                // The rows the table is filtered to; the dashboard's export has the full history
                params: {
                    currency: currencyParam,
                    type: typeParam,
                    search: searchParam,
                    date: dateParam,
                    ...timeZoneParams()
                },
                responseType: 'blob'
            });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            const filename = `${currencyParam === 'all' ? 'all' : currencyParam.slice(0, -1)}_transactions_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '_')}.csv`;
            link.setAttribute('download', filename);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
            toast.success('Transaction history exported.');
        } catch (error) {
            console.error('Export failed:', error);
            toast.error('Failed to export transaction data.');
        }
    };

    const formatDate = (dateString) => {
        if (!dateString) return '';
        try {
            const date = new Date(dateString);
            return date.toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });
        } catch {
            return dateString;
        }
    };

    return (
        <div className="admin-transactions-page">
            <Link to="/admin" className="back-link">
                <ArrowLeft size={16} aria-hidden="true" /> Back to Dashboard
            </Link>

            <AdminPageHeader title={dateParam ? `${BREAKDOWN_TITLES[currencyParam]} — ${formatDateLabel(dateParam)}` : TITLES[currencyParam]}>
                <form className="search-bar" onSubmit={handleSearchSubmit}>
                    <Search size={18} />
                    <input 
                        type="text"
                        aria-label="Search transactions"
                        placeholder="Search by user or reason..." 
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </form>
                <button className="primary-btn export-btn" onClick={handleExport}>
                    <Download size={18} /> Export CSV
                </button>
                
            </AdminPageHeader>

            {dateParam && (
                <div className="date-filter-chip">
                    <span>
                        Showing {UNIT_NAMES[currencyParam]} {typeParam === 'spent' ? 'spent' : 'earned'} on <strong>{formatDateLabel(dateParam)}</strong>
                    </span>
                    <button type="button" className="date-filter-clear" onClick={handleClearDate}>
                        Clear date
                    </button>
                </div>
            )}

            <div className="filter-tabs-container">
                <div className="filter-tabs" role="tablist" aria-label="Currency filter">
                    {CURRENCIES.map(currency => (
                        <button
                            key={currency}
                            role="tab"
                            aria-selected={currencyParam === currency}
                            className={`tab-btn ${currencyParam === currency ? 'active' : ''}`}
                            onClick={() => handleCurrencyChange(currency)}
                        >
                            {CURRENCY_LABELS[currency]}
                        </button>
                    ))}
                </div>
                <div className="filter-tabs" role="tablist" aria-label="Transaction type filter">
                    <button 
                        role="tab"
                        aria-selected={typeParam === 'all'}
                        className={`tab-btn ${typeParam === 'all' ? 'active' : ''}`}
                        onClick={() => handleTypeChange('all')}
                    >
                        {isPhone ? 'All' : 'All Transactions'}
                    </button>
                    <button 
                        role="tab"
                        aria-selected={typeParam === 'earned'}
                        className={`tab-btn ${typeParam === 'earned' ? 'active' : ''}`}
                        onClick={() => handleTypeChange('earned')}
                    >
                        {isPhone ? earnedLabel : `${earnedLabel} (+)`}
                    </button>
                    <button 
                        role="tab"
                        aria-selected={typeParam === 'spent'}
                        className={`tab-btn ${typeParam === 'spent' ? 'active' : ''}`}
                        onClick={() => handleTypeChange('spent')}
                    >
                        {isPhone ? spentLabel : `${spentLabel} (-)`}
                    </button>
                </div>
            </div>

            <div className="transactions-table-container card">
                {isLoading ? (
                    <SkeletonGroup className="transactions-skeleton p-1rem" label="Loading transactions...">
                        {[1, 2, 3, 4, 5].map(i => (
                            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '16px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                                <div className="d-flex align-center gap-12">
                                    <Skeleton height="36px" width="36px" borderRadius="50%" />
                                    <Skeleton height="18px" width="120px" />
                                </div>
                                <Skeleton height="18px" width="60px" />
                                <Skeleton height="18px" width="200px" />
                                <Skeleton height="18px" width="100px" />
                            </div>
                        ))}
                    </SkeletonGroup>
                ) : (
                    <>
                        <table className="transactions-table">
                            <thead>
                                <tr>
                                    <th>User</th>
                                    <th>Amount</th>
                                    <th>Reason</th>
                                    <th>Date & Time</th>
                                </tr>
                            </thead>
                            <tbody>
                                {transactions.length > 0 ? (
                                    transactions.map(tx => (
                                        <tr key={`${tx.currency || 'ducks'}-${tx.id}`}>
                                            <td>
                                                <div className="user-cell">
                                                    <span className="user-name">{tx.nickname || tx.username}</span>
                                                    <span className="user-handle">@{tx.username}</span>
                                                </div>
                                            </td>
                                            <td>
                                                <div className={`amount-badge ${tx.amount > 0 ? 'positive' : 'negative'}`}>
                                                    {tx.amount > 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                                                    <span>{formatAmount(tx.amount, tx.currency)}</span>
                                                </div>
                                            </td>
                                            <td>
                                                <span className="reason-text">{tx.reason || 'No reason provided'}</span>
                                            </td>
                                            <td>
                                                <span className="date-text">{formatDate(tx.timestamp)}</span>
                                            </td>
                                        </tr>
                                    ))
                                ) : (
                                    <tr>
                                        <td colSpan="4" className="empty-row">
                                            No transactions found matching your criteria.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>

                        {transactions.length > 0 && (
                            <div className="pagination-container">
                                <div className="pagination-info">
                                    Showing <strong>{(pageParam - 1) * 20 + 1}-{Math.min(pageParam * 20, total)}</strong> of <strong>{total}</strong> transactions
                                </div>
                                <div className="pagination-controls">
                                    <button 
                                        className="pagination-btn" 
                                        onClick={() => handlePageChange(pageParam - 1)}
                                        disabled={pageParam <= 1 || isRefreshing}
                                    >
                                        <ChevronLeft size={16} /> Previous
                                    </button>
                                    <div className="pagination-pages">
                                        <span className="page-indicator">Page <strong>{pageParam}</strong> of {pages}</span>
                                    </div>
                                    <button 
                                        className="pagination-btn" 
                                        onClick={() => handlePageChange(pageParam + 1)}
                                        disabled={pageParam >= pages || isRefreshing}
                                    >
                                        Next <ChevronRight size={16} />
                                    </button>
                                </div>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
};

export default DuckTransactions;

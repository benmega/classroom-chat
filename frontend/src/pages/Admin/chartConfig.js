export const getChartConfig = (chartData, isPhone = false) => {
    // Phones: small markers, none at all once there are too many points to tell apart.
    const dense = (chartData?.labels?.length || 0) > 14;
    const phonePoints = isPhone ? { pointRadius: dense ? 0 : 3, pointBorderWidth: 2, tension: 0.3 } : {};
    return {
        labels: chartData?.labels || [],
        datasets: [
            {
                label: 'Ducks Earned',
                data: chartData?.earned || [],
                borderColor: '#10b981', // --success-color
                backgroundColor: (context) => {
                    const ctx = context.chart.ctx;
                    const gradient = ctx.createLinearGradient(0, 0, 0, 400);
                    gradient.addColorStop(0, 'rgba(16, 185, 129, 0.4)');
                    gradient.addColorStop(1, 'rgba(16, 185, 129, 0.0)');
                    return gradient;
                },
                fill: true,
                tension: 0.5,
                pointRadius: 6,
                pointHoverRadius: 8,
                pointBackgroundColor: '#fff',
                pointBorderColor: '#10b981',
                pointBorderWidth: 3,
                ...phonePoints,
            },
            {
                label: 'Ducks Spent',
                data: chartData?.spent || [],
                borderColor: '#ef4444', // --error-color
                backgroundColor: (context) => {
                    const ctx = context.chart.ctx;
                    const gradient = ctx.createLinearGradient(0, 0, 0, 400);
                    gradient.addColorStop(0, 'rgba(239, 68, 68, 0.3)');
                    gradient.addColorStop(1, 'rgba(239, 68, 68, 0.0)');
                    return gradient;
                },
                fill: true,
                tension: 0.5,
                pointRadius: 6,
                pointHoverRadius: 8,
                pointBackgroundColor: '#fff',
                pointBorderColor: '#ef4444',
                pointBorderWidth: 3,
                ...phonePoints,
            }
        ]
    };
};

export const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
        legend: { 
            position: 'top', 
            align: 'end',
            labels: { 
                usePointStyle: true, 
                boxWidth: 8,
                padding: 20,
                font: { size: 13, weight: '700', family: "'Outfit', sans-serif" } 
            } 
        },
        tooltip: { 
            backgroundColor: 'rgba(15, 23, 42, 0.9)',
            padding: 16, 
            borderRadius: 16, 
            titleFont: { size: 14, family: "'Outfit', sans-serif" },
            bodyFont: { size: 13, family: "'Inter', sans-serif" },
            displayColors: true,
            usePointStyle: true
        }
    },
    scales: {
        y: { 
            beginAtZero: true, 
            border: { display: false },
            grid: { color: 'rgba(241, 245, 249, 0.5)' },
            ticks: { font: { weight: '600' }, color: '#64748b' }
        },
        x: { 
            grid: { display: false },
            ticks: { font: { weight: '600' }, color: '#64748b' }
        }
    }
};

// Phone variants: legend at the start in 12px type, small swatches, few unrotated ticks.
const phoneLegend = {
    labels: { usePointStyle: true, boxWidth: 8, boxHeight: 8, padding: 12, font: { size: 12, weight: '700', family: "'Outfit', sans-serif" } }
};

export const phoneChartOptions = {
    ...chartOptions,
    plugins: {
        ...chartOptions.plugins,
        legend: { position: 'top', align: 'start', ...phoneLegend }
    },
    scales: {
        y: { ...chartOptions.scales.y, ticks: { ...chartOptions.scales.y.ticks, maxTicksLimit: 5, font: { size: 12, weight: '600' } } },
        x: { ...chartOptions.scales.x, ticks: { ...chartOptions.scales.x.ticks, maxRotation: 0, autoSkip: true, maxTicksLimit: 5, font: { size: 12, weight: '600' } } }
    }
};

export const phonePieOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
        legend: { position: 'bottom', labels: { boxWidth: 12, boxHeight: 12, padding: 12, font: { size: 12 } } }
    }
};

const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const multer = require('multer');
const { Pool } = require('pg');
const pdfParse = require('pdf-parse');
const PDFParser = require('pdf2json');
const { createWorker } = require('tesseract.js');

const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.DATABASE_URL) {
    console.error('❌ Ошибка: DATABASE_URL не задан!');
    process.exit(1);
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
    connectionTimeoutMillis: 10000,
});

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({ 
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 }
});

// ==================== ПОЛНЫЙ СПИСОК ГОСТОВ И МЕТОДИК ====================
const DEFAULT_STANDARDS = [
    "ГОСТ 10852-86", "ГОСТ 10967-2019", "ГОСТ 13586.3-2015", "ГОСТ 27988-88",
    "ГОСТ 29141-91", "ГОСТ 29142-91", "ГОСТ 32164-2013", "ГОСТ 33303-2015",
    "ГОСТ ИСО 6644-97", "ГОСТ ISO 24333-2017", "СТБ 1053-98", "СТБ 1056-98",
    "СТ РК ГОСТ Р 50436-2003", "СТ РК 1623-2007", "СТ РК 1890-1-2009",
    "СТ РК 1890-2-2009", "СТ РК 1890-3-2009", "ГОСТ CEN/TS 15568-2015",
    "ГОСТ 10853-88", "ГОСТ 13586.6-93", "ГОСТ 28666.1-90", "ГОСТ 28666.2-90",
    "ГОСТ 28666.3-90", "ГОСТ 28666.4-90", "ГОСТ 34165-2017", "ГОСТ ISO 16002-2013",
    "ГОСТ 10854-2015", "ГОСТ 13496.11-74", "ГОСТ 28419-97", "ГОСТ 30483-97",
    "ГОСТ 31646-2012", "ГОСТ ISO 658-2013", "ГОСТ EN 16378-2022", "ГОСТ 13496.19-2015",
    "ГОСТ 30711-2001", "ГОСТ 31653-2012", "ГОСТ 31748-2012", "ГОСТ 32251-2013",
    "ГОСТ 33780-2016", "ГОСТ 34108-2017", "ГОСТ 34140-2017", "ГОСТ 32587-2013",
    "ГОСТ EN 13585-2013", "ГОСТ EN 14132-2013", "ГОСТ EN 14352-2013",
    "ГОСТ ISO 14718-2017", "ГОСТ 28001-88", "ГОСТ 31673-2012", "ГОСТ 31691-2012",
    "ГОСТ 31983-2012", "ГОСТ 33682-2015", "ГОСТ ISO 15141-2021", "ГОСТ ISO 17372-2016",
    "ГОСТ EN 15791-2015", "ГОСТ EN 15835-2013", "ГОСТ EN 15850-2013",
    "ГОСТ EN 15851-2013", "ГОСТ EN 15891-2013", "СТБ ГОСТ Р 51116-2002",
    "СТБ 15141-1-2012", "ГОСТ Р 51116-2017", "ГОСТ Р 55448-2013", "СТ РК 1988-2010",
    "СТ РК 2358-2013", "ГОСТ 34449-2018",
    "ГОСТ 32161-2013", "ГОСТ 32163-2013", "ГОСТ Р 54040-2010",
    "ГОСТ 34104-2017", "ГОСТ 34150-2017", "ГОСТ ИСО 21569-2009",
    "ГОСТ 26927-86", "ГОСТ 26930-86", "ГОСТ 26932-86", "ГОСТ 26933-86",
    "ГОСТ 30178-96", "ГОСТ 30538-97", "ГОСТ 30692-2000", "ГОСТ 30823-2002"
];

const DEFAULT_TR15_INDICATORS = [
    { name: "свинец", active: true, keywords: ["свинец", "свинца", "pb", "lead"], fuzzy: true },
    { name: "мышьяк", active: true, keywords: ["мышьяк", "мышьяка", "as", "arsenic"], fuzzy: true },
    { name: "кадмий", active: true, keywords: ["кадмий", "кадмия", "cd", "cadmium"], fuzzy: true },
    { name: "ртуть", active: true, keywords: ["ртуть", "ртути", "hg", "mercury"], fuzzy: true },
    { name: "афлатоксин В1", active: true, keywords: ["афлатоксин в1", "афлатоксин b1", "афлатоксин"], fuzzy: false },
    { name: "дезоксиниваленол", active: true, keywords: ["дезоксиниваленол", "дон", "вомитоксин", "don"], fuzzy: false },
    { name: "Т-2 токсин", active: true, keywords: ["т-2 токсин", "t-2 токсин", "токсин т-2"], fuzzy: false },
    { name: "зеараленон", active: true, keywords: ["зеараленон", "zearalenone", "zen"], fuzzy: false },
    { name: "охратоксин А", active: true, keywords: ["охратоксин а", "охратоксин a", "ochratoxin"], fuzzy: false },
    { name: "бенз(а)пирен", active: true, keywords: ["бенз(а)пирен", "бензапирен", "benzopyrene"], fuzzy: false },
    { name: "цезий-137", active: true, keywords: ["цезий-137", "cs-137", "цезий 137"], fuzzy: false },
    { name: "стронций-90", active: true, keywords: ["стронций-90", "sr-90", "стронций 90"], fuzzy: false },
    { name: "зараженность вредителями", active: true, keywords: ["зараженность", "вредители", "насекомые", "клещи"], fuzzy: false },
    { name: "нитраты", active: true, keywords: ["нитраты", "нитриты"], fuzzy: false }
];

async function initDb() {
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS laboratories (
                accred_number TEXT PRIMARY KEY,
                full_name TEXT,
                created_at TIMESTAMP DEFAULT NOW()
            )
        `);
        
        await pool.query(`
            CREATE TABLE IF NOT EXISTS pdf_files (
                id SERIAL PRIMARY KEY,
                accred_number TEXT REFERENCES laboratories(accred_number) ON DELETE CASCADE,
                original_name TEXT,
                type TEXT,
                uploaded TIMESTAMP,
                size INTEGER,
                text_preview TEXT,
                found_indicators TEXT[],
                found_details JSONB,
                missing_indicators TEXT[],
                found_count INTEGER,
                missing_count INTEGER,
                total_indicators INTEGER,
                extracted_accred_number TEXT,
                extracted_lab_name TEXT,
                found_standards TEXT[],
                standards_details JSONB,
                missing_standards TEXT[],
                found_standards_count INTEGER,
                total_standards INTEGER,
                pdf_data BYTEA
            )
        `);
        
        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value JSONB,
                updated_at TIMESTAMP DEFAULT NOW()
            )
        `);
        
        console.log('✅ База данных готова');
    } catch (err) {
        console.error('❌ Ошибка БД:', err.message);
        throw err;
    }
}

async function getIndicators() {
    const result = await pool.query("SELECT value FROM app_settings WHERE key = 'indicators'");
    if (result.rows.length > 0) return result.rows[0].value;
    
    const defaults = { tr15: DEFAULT_TR15_INDICATORS, custom: [] };
    await pool.query("INSERT INTO app_settings (key, value) VALUES ('indicators', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(defaults)]);
    return defaults;
}

async function getStandards() {
    const result = await pool.query("SELECT value FROM app_settings WHERE key = 'standards'");
    if (result.rows.length > 0) return result.rows[0].value;
    
    const defaults = { list: DEFAULT_STANDARDS, active: true };
    await pool.query("INSERT INTO app_settings (key, value) VALUES ('standards', $1) ON CONFLICT (key) DO NOTHING", [JSON.stringify(defaults)]);
    return defaults;
}

// Улучшенное извлечение текста из PDF
async function extractTextFromPDF(pdfBuffer) {
    let text = '';
    let extractedBy = 'pdf-parse';
    
    try {
        // Пробуем pdf-parse сначала
        const data = await pdfParse(pdfBuffer);
        text = data.text || '';
        console.log(`📄 pdf-parse извлек ${text.length} символов`);
        
        // Если текст очень короткий или содержит мало русских букв, пробуем pdf2json
        const russianChars = (text.match(/[а-яА-ЯёЁ]/g) || []).length;
        if (text.length < 500 || russianChars < 50) {
            console.log('🔄 Текст короткий, пробуем pdf2json...');
            const pdf2jsonText = await extractWithPdf2Json(pdfBuffer);
            if (pdf2jsonText && pdf2jsonText.length > text.length) {
                text = pdf2jsonText;
                extractedBy = 'pdf2json';
                console.log(`📄 pdf2json извлек ${text.length} символов`);
            }
        }
        
        // Очистка и нормализация текста
        text = cleanExtractedText(text);
        
        return { text, extractedBy };
    } catch (err) {
        console.error('Ошибка извлечения текста:', err.message);
        return { text: '', extractedBy: 'error' };
    }
}

// Извлечение через pdf2json
function extractWithPdf2Json(pdfBuffer) {
    return new Promise((resolve) => {
        const pdfParser = new PDFParser(null, 1);
        let resultText = '';
        
        pdfParser.on('pdfParser_dataError', (err) => {
            console.error('pdf2json ошибка:', err);
            resolve('');
        });
        
        pdfParser.on('pdfParser_dataReady', (pdfData) => {
            try {
                if (pdfData && pdfData.Pages) {
                    for (const page of pdfData.Pages) {
                        if (page.Texts) {
                            for (const textItem of page.Texts) {
                                if (textItem.R) {
                                    for (const line of textItem.R) {
                                        if (line.T) {
                                            // Декодируем URI-encoded текст
                                            let decoded = decodeURIComponent(line.T);
                                            resultText += decoded + ' ';
                                        }
                                    }
                                }
                            }
                            resultText += '\n';
                        }
                    }
                }
                resolve(resultText);
            } catch (err) {
                console.error('Ошибка обработки pdf2json:', err);
                resolve('');
            }
        });
        
        pdfParser.parseBuffer(pdfBuffer);
    });
}

// Очистка и нормализация текста
function cleanExtractedText(text) {
    if (!text) return '';
    
    // Замена множественных пробелов
    let cleaned = text.replace(/\s+/g, ' ');
    
    // Восстановление разрывов слов (частое явление в PDF)
    cleaned = cleaned.replace(/([а-яА-ЯёЁ])\- ([а-яА-ЯёЁ])/gi, '$1$2');
    cleaned = cleaned.replace(/([а-яА-ЯёЁ]) ([а-яА-ЯёЁ])/gi, (match, p1, p2) => {
        // Проверяем, не являются ли эти части одного слова
        const testWord = p1 + p2;
        if (testWord.length > 3 && /[а-яА-ЯёЁ]/.test(testWord)) {
            return p1 + p2;
        }
        return match;
    });
    
    return cleaned;
}

// Расширенный поиск ГОСТов с множеством вариантов
// ==================== УЛУЧШЕННЫЙ ПОИСК ГОСТОВ ====================
function searchStandards(text, standardsList) {
    if (!text || !standardsList || standardsList.length === 0) {
        return { found: [], missing: [], details: [], foundCount: 0, totalCount: 0 };
    }

    const found = [];
    const missing = [];
    const details = [];
    const foundSet = new Set();

    // Для каждого стандарта из списка
    for (const standard of standardsList) {
        // Извлекаем основной номер (цифры) и год (если есть)
        const mainMatch = standard.match(/(\d{4,6})(?:[-\/](\d{4}))?/);
        if (!mainMatch) {
            missing.push(standard);
            continue;
        }
        
        const mainNumber = mainMatch[1];      // например "32163"
        const year = mainMatch[2];            // например "2013" или undefined
        const hasYear = !!year;
        
        // Определяем префикс (ГОСТ, ГОСТ Р, СТБ, СТ РК и т.д.)
        let prefix = '';
        if (standard.match(/ГОСТ\s+Р/i)) prefix = 'гост\\s+р';
        else if (standard.match(/ГОСТ/i)) prefix = 'гост';
        else if (standard.match(/СТБ/i)) prefix = 'стб';
        else if (standard.match(/СТ\s+РК/i)) prefix = 'ст\\s+рк';
        else if (standard.match(/СТ\s+РК/i)) prefix = 'ст\\s+рк';
        else prefix = '';
        
        // Генерируем все возможные варианты написания
        const variants = [];
        
        // 1. Полный вариант: ГОСТ 32163-2013
        if (hasYear) {
            variants.push(`${prefix}\\s+${mainNumber}-${year}`);
            variants.push(`${prefix}\\s+${mainNumber}/${year}`);
            variants.push(`${prefix}\\s+${mainNumber}\\.${year}`);
            variants.push(`${prefix}\\s+${mainNumber}‑${year}`); // тире-минус
        }
        
        // 2. Без года: ГОСТ 32163
        variants.push(`${prefix}\\s+${mainNumber}`);
        
        // 3. Только номер (если контекст подскажет)
        variants.push(`\\b${mainNumber}\\b`);
        
        // 4. С точкой вместо дефиса
        if (hasYear) {
            variants.push(`${prefix}\\s+${mainNumber}\\.${year}`);
        }
        
        // 5. Сокращенный год: ГОСТ 32163-13
        if (hasYear && year.length === 4) {
            const shortYear = year.slice(-2);
            variants.push(`${prefix}\\s+${mainNumber}-${shortYear}`);
        }
        
        let foundFlag = false;
        let matchedContext = '';
        let matchedVariant = '';
        
        // Пробуем каждый вариант
        for (const variant of variants) {
            if (variant === `\\b${mainNumber}\\b` && !prefix) {
                // Для поиска просто номера — нужен строгий контекст
                const numRegex = new RegExp(`\\b${mainNumber}\\b`, 'gi');
                let match;
                while ((match = numRegex.exec(text)) !== null) {
                    // Проверяем контекст вокруг номера (50 символов до)
                    const start = Math.max(0, match.index - 80);
                    const contextBefore = text.substring(start, match.index).toLowerCase();
                    
                    // Разрешающие слова (ГОСТ, СТБ, СТ РК, метод, методика)
                    const allowedWords = ['гост', 'стб', 'ст рк', 'метод', 'методика'];
                    // Запрещающие слова (МИ, МР, МУК, рекомендации)
                    const forbiddenWords = ['ми ', 'мр ', 'мук ', 'методические рекомендации', 'методические указания', 'вниикр'];
                    
                    let hasAllowed = allowedWords.some(w => contextBefore.includes(w));
                    let hasForbidden = forbiddenWords.some(w => contextBefore.includes(w));
                    
                    // Если есть разрешающее слово и нет запрещающего — считаем найденным
                    if (hasAllowed && !hasForbidden) {
                        foundFlag = true;
                        const ctxStart = Math.max(0, match.index - 200);
                        const ctxEnd = Math.min(text.length, match.index + mainNumber.length + 200);
                        matchedContext = text.substring(ctxStart, ctxEnd).trim();
                        matchedVariant = mainNumber;
                        break;
                    }
                }
            } else {
                // Обычный поиск с префиксом
                const regex = new RegExp(variant, 'i');
                const match = regex.exec(text);
                if (match) {
                    // Дополнительная проверка: нет ли перед ним запрещающих слов
                    const startCheck = Math.max(0, match.index - 50);
                    const contextBefore = text.substring(startCheck, match.index).toLowerCase();
                    const forbiddenWords = ['ми ', 'мр ', 'мук ', 'методические рекомендации', 'методические указания', 'вниикр'];
                    let hasForbidden = forbiddenWords.some(w => contextBefore.includes(w));
                    
                    if (!hasForbidden) {
                        foundFlag = true;
                        const ctxStart = Math.max(0, match.index - 200);
                        const ctxEnd = Math.min(text.length, match.index + match[0].length + 200);
                        matchedContext = text.substring(ctxStart, ctxEnd).trim();
                        matchedVariant = match[0];
                        break;
                    } else {
                        console.log(`⛔ Игнорируем ложное срабатывание: ${standard} (рядом с запрещающим словом: ${contextBefore.substring(0, 50)})`);
                    }
                }
            }
        }
        
        if (foundFlag && !foundSet.has(standard)) {
            foundSet.add(standard);
            found.push(standard);
            details.push({ 
                name: standard, 
                context: matchedContext.substring(0, 500),
                matchedAs: matchedVariant
            });
            console.log(`✅ Найден ГОСТ: ${standard} (как "${matchedVariant}")`);
        } else if (!foundFlag) {
            missing.push(standard);
        }
    }
    
    console.log(`📚 Итог: найдено ГОСТов ${found.length}/${standardsList.length}`);
    return {
        found: found,
        missing: missing,
        details: details,
        foundCount: found.length,
        totalCount: standardsList.length
    };
}

function searchIndicators(text, allIndicators) {
    const textLower = text.toLowerCase();
    const found = [];
    const missing = [];
    const details = [];
    const foundSet = new Set();
    
    for (const indicator of allIndicators) {
        const indicatorName = indicator.name;
        const keywords = indicator.keywords || [indicatorName.toLowerCase()];
        
        let foundFlag = false;
        let matchedKeyword = '';
        
        for (const kw of keywords) {
            if (textLower.includes(kw.toLowerCase())) {
                foundFlag = true;
                matchedKeyword = kw;
                break;
            }
        }
        
        if (foundFlag && !foundSet.has(indicatorName)) {
            foundSet.add(indicatorName);
            found.push(indicatorName);
            
            // Извлекаем контекст
            const index = textLower.indexOf(matchedKeyword.toLowerCase());
            if (index !== -1) {
                const start = Math.max(0, index - 150);
                const end = Math.min(text.length, index + matchedKeyword.length + 150);
                let context = text.substring(start, end);
                details.push({ name: indicatorName, context: context.trim() });
            } else {
                details.push({ name: indicatorName, context: '' });
            }
        } else if (!foundFlag) {
            missing.push(indicatorName);
        }
    }
    
    return { found, missing, details, foundCount: found.length, totalCount: allIndicators.length };
}

async function extractFromPdf(pdfBuffer) {
    console.log('🔍 Начинаем извлечение текста из PDF...');
    const { text, extractedBy } = await extractTextFromPDF(pdfBuffer);
    
    console.log(`📝 Извлечено ${text.length} символов текста (${extractedBy})`);
    console.log(`📄 Первые 500 символов текста:\n${text.substring(0, 500)}`);
    
    const indicators = await getIndicators();
    const standardsConfig = await getStandards();
    
    const activeTr15 = indicators.tr15.filter(i => i.active !== false);
    const customIndicators = indicators.custom.map(name => ({ name: name, keywords: [name.toLowerCase()] }));
    const allIndicators = [...activeTr15, ...customIndicators];
    
    console.log(`🔎 Ищем ${allIndicators.length} показателей...`);
    const indicatorsResult = searchIndicators(text, allIndicators);
    
    console.log(`🔎 Ищем ${standardsConfig.list.length} ГОСТов...`);
    const standardsResult = searchStandards(text, standardsConfig.list);
    
    let extractedAccredNumber = '';
    const accredMatch = text.match(/RA\.RU\.[A-Z0-9]+/i);
    if (accredMatch) extractedAccredNumber = accredMatch[0];
    
    let extractedLabName = '';
    const nameMatch = text.match(/Испытательная лаборатория\s+([^\n]{10,200})/i);
    if (nameMatch && nameMatch[1]) extractedLabName = nameMatch[1].trim();
    
    console.log(`📊 Результаты: Показателей ${indicatorsResult.foundCount}/${indicatorsResult.totalCount}, ГОСТов ${standardsResult.foundCount}/${standardsResult.totalCount}`);
    
    return {
        foundIndicators: indicatorsResult.found,
        foundDetails: indicatorsResult.details,
        missingIndicators: indicatorsResult.missing,
        foundCount: indicatorsResult.foundCount,
        missingCount: indicatorsResult.missing.length,
        totalIndicators: indicatorsResult.totalCount,
        foundStandards: standardsResult.found,
        standardsDetails: standardsResult.details,
        missingStandards: standardsResult.missing,
        foundStandardsCount: standardsResult.foundCount,
        totalStandards: standardsResult.totalCount,
        textPreview: text.substring(0, 5000),
        extractedAccredNumber: extractedAccredNumber,
        extractedLabName: extractedLabName,
        extractionMethod: extractedBy
    };
}

// API endpoints
app.get('/api/labs', async (req, res) => {
    try {
        const labsResult = await pool.query(`
            SELECT l.*, COALESCE(json_agg(json_build_object(
                'id', p.id, 'originalName', p.original_name, 'type', p.type,
                'uploaded', p.uploaded, 'size', p.size, 'textPreview', p.text_preview,
                'foundIndicators', p.found_indicators, 'foundDetails', p.found_details,
                'missingIndicators', p.missing_indicators, 'foundCount', p.found_count,
                'missingCount', p.missing_count, 'totalIndicators', p.total_indicators,
                'extractedAccredNumber', p.extracted_accred_number, 'extractedLabName', p.extracted_lab_name,
                'foundStandards', p.found_standards, 'standardsDetails', p.standards_details,
                'missingStandards', p.missing_standards, 'foundStandardsCount', p.found_standards_count,
                'totalStandards', p.total_standards
            )) FILTER (WHERE p.id IS NOT NULL), '[]') as pdfs
            FROM laboratories l
            LEFT JOIN pdf_files p ON l.accred_number = p.accred_number
            GROUP BY l.accred_number ORDER BY l.created_at DESC
        `);
        
        res.json(labsResult.rows.map(row => ({
            accredNumber: row.accred_number,
            fullName: row.full_name,
            pdfs: row.pdfs || []
        })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/upload-pdf', upload.single('pdf'), async (req, res) => {
    const { accredNumber, labFullName, pdfType } = req.body;
    if (!accredNumber || !req.file) return res.status(400).json({ error: 'Номер аккредитации и PDF обязательны' });
    
    try {
        const extracted = await extractFromPdf(req.file.buffer);
        
        await pool.query(
            `INSERT INTO laboratories (accred_number, full_name) VALUES ($1, $2) ON CONFLICT (accred_number) DO UPDATE SET full_name = EXCLUDED.full_name`,
            [accredNumber, labFullName || extracted.extractedLabName || accredNumber]
        );
        
        const result = await pool.query(
            `INSERT INTO pdf_files (
                accred_number, original_name, type, uploaded, size, text_preview,
                found_indicators, found_details, missing_indicators, found_count, missing_count, total_indicators,
                extracted_accred_number, extracted_lab_name, pdf_data,
                found_standards, standards_details, missing_standards, found_standards_count, total_standards
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20) RETURNING id`,
            [
                accredNumber, req.file.originalname, pdfType, new Date().toISOString(), req.file.size,
                extracted.textPreview, extracted.foundIndicators, JSON.stringify(extracted.foundDetails),
                extracted.missingIndicators, extracted.foundCount, extracted.missingCount, extracted.totalIndicators,
                extracted.extractedAccredNumber, extracted.extractedLabName, req.file.buffer,
                extracted.foundStandards, JSON.stringify(extracted.standardsDetails), extracted.missingStandards,
                extracted.foundStandardsCount, extracted.totalStandards
            ]
        );
        
        res.json({ success: true, fileId: result.rows[0].id, fileInfo: {
            foundCount: extracted.foundCount, totalIndicators: extracted.totalIndicators,
            foundStandardsCount: extracted.foundStandardsCount, totalStandards: extracted.totalStandards,
            extractionMethod: extracted.extractionMethod
        }});
    } catch (err) {
        console.error('❌ Ошибка:', err);
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/indicators', async (req, res) => {
    try { res.json(await getIndicators()); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/indicators', async (req, res) => {
    try {
        await pool.query("INSERT INTO app_settings (key, value, updated_at) VALUES ('indicators', $1, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()", [JSON.stringify(req.body)]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/standards', async (req, res) => {
    try { res.json(await getStandards()); } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/standards', async (req, res) => {
    try {
        await pool.query("INSERT INTO app_settings (key, value, updated_at) VALUES ('standards', $1, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()", [JSON.stringify(req.body)]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/labs/:accredNumber/reprocess', async (req, res) => {
    const accredNumber = decodeURIComponent(req.params.accredNumber);
    try {
        const pdfsResult = await pool.query(`SELECT id, pdf_data FROM pdf_files WHERE accred_number = $1`, [accredNumber]);
        for (const row of pdfsResult.rows) {
            const extracted = await extractFromPdf(row.pdf_data);
            await pool.query(
                `UPDATE pdf_files SET
                    found_indicators = $1, found_details = $2, missing_indicators = $3,
                    found_count = $4, missing_count = $5, total_indicators = $6,
                    found_standards = $7, standards_details = $8, missing_standards = $9,
                    found_standards_count = $10, total_standards = $11,
                    text_preview = $12
                WHERE id = $13`,
                [extracted.foundIndicators, JSON.stringify(extracted.foundDetails), extracted.missingIndicators,
                 extracted.foundCount, extracted.missingCount, extracted.totalIndicators,
                 extracted.foundStandards, JSON.stringify(extracted.standardsDetails), extracted.missingStandards,
                 extracted.foundStandardsCount, extracted.totalStandards,
                 extracted.textPreview, row.id]
            );
        }
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/labs/:accredNumber/pdf/:pdfId', async (req, res) => {
    try {
        await pool.query(`DELETE FROM pdf_files WHERE id = $1`, [parseInt(req.params.pdfId)]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/labs/:accredNumber', async (req, res) => {
    try {
        await pool.query(`DELETE FROM laboratories WHERE accred_number = $1`, [decodeURIComponent(req.params.accredNumber)]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/api/labs/:accredNumber', async (req, res) => {
    try {
        await pool.query(`UPDATE laboratories SET full_name = $1 WHERE accred_number = $2`, [req.body.fullName, decodeURIComponent(req.params.accredNumber)]);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'index.html')); });

async function startServer() {
    try {
        await initDb();
        app.listen(PORT, '0.0.0.0', () => console.log(`🚀 Сервер запущен на порту ${PORT}`));
    } catch (err) {
        console.error('❌ Ошибка:', err.message);
        process.exit(1);
    }
}

startServer();
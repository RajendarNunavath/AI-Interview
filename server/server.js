import express from 'express'
import sqlite3 from 'sqlite3'
import cors from 'cors'
import bcryptjs from 'bcryptjs'
import { fileURLToPath } from 'url'
import { dirname } from 'path'
import path from 'path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const app = express()
const PORT = 5000

// Middleware
app.use(cors())
app.use(express.json())

// Initialize SQLite Database
const dbPath = path.join(__dirname, 'database.db')
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error opening database:', err)
  } else {
    console.log('Connected to SQLite database')
    initializeDatabase()
  }
})

// Initialize database tables
function initializeDatabase() {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `, (err) => {
    if (err) {
      console.error('Error creating users table:', err)
    } else {
      console.log('Users table initialized')
      // Insert demo user if it doesn't exist
      insertDemoUser()
    }
  })

  // Create interview results table
  db.run(`
    CREATE TABLE IF NOT EXISTS interview_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      technologies TEXT NOT NULL,
      score INTEGER NOT NULL,
      answers TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `, (err) => {
    if (err) {
      console.error('Error creating interview_results table:', err)
    } else {
      console.log('Interview results table initialized')
    }
  })
}

// Insert demo user
function insertDemoUser() {
  const hashedPassword = bcryptjs.hashSync('password123', 10)
  
  db.run(
    `INSERT OR IGNORE INTO users (name, email, username, password) VALUES (?, ?, ?, ?)`,
    ['Demo User', 'demo@example.com', 'demo', hashedPassword],
    (err) => {
      if (err) {
        console.error('Error inserting demo user:', err)
      } else {
        console.log('Demo user ready')
      }
    }
  )
}

// Routes

// Sign Up
app.post('/api/signup', (req, res) => {
  const { name, email, username, password } = req.body

  // Validation
  if (!name || !email || !username || !password) {
    return res.status(400).json({ error: 'All fields are required' })
  }

  if (username.length < 3) {
    return res.status(400).json({ error: 'Username must be at least 3 characters' })
  }

  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' })
  }

  // Hash password
  const hashedPassword = bcryptjs.hashSync(password, 10)

  // Insert user
  db.run(
    `INSERT INTO users (name, email, username, password) VALUES (?, ?, ?, ?)`,
    [name, email, username, hashedPassword],
    function(err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint failed')) {
          if (err.message.includes('email')) {
            return res.status(400).json({ error: 'Email already exists' })
          } else if (err.message.includes('username')) {
            return res.status(400).json({ error: 'Username already exists' })
          }
        }
        return res.status(500).json({ error: 'Error creating account' })
      }
      res.status(201).json({ 
        message: 'Account created successfully',
        userId: this.lastID
      })
    }
  )
})

// Login
app.post('/api/login', (req, res) => {
  const { username, password } = req.body

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' })
  }

  db.get(
    `SELECT id, name, email, username, password FROM users WHERE username = ?`,
    [username],
    (err, user) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' })
      }

      if (!user) {
        return res.status(401).json({ error: 'Invalid username or password' })
      }

      // Verify password
      const isPasswordValid = bcryptjs.compareSync(password, user.password)

      if (!isPasswordValid) {
        return res.status(401).json({ error: 'Invalid username or password' })
      }

      // Return user data without password
      res.json({
        message: 'Login successful',
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          username: user.username
        }
      })
    }
  )
})

// Save interview results
app.post('/api/interview-results', (req, res) => {
  const { userId, technologies, score, answers } = req.body

  if (!userId || !technologies || score === undefined || !answers) {
    return res.status(400).json({ error: 'All fields are required' })
  }

  db.run(
    `INSERT INTO interview_results (user_id, technologies, score, answers) VALUES (?, ?, ?, ?)`,
    [userId, technologies, score, JSON.stringify(answers)],
    function(err) {
      if (err) {
        return res.status(500).json({ error: 'Error saving interview results' })
      }
      res.status(201).json({
        message: 'Interview results saved successfully',
        resultId: this.lastID
      })
    }
  )
})

// Get user interview history
app.get('/api/interview-results/:userId', (req, res) => {
  const { userId } = req.params

  db.all(
    `SELECT id, technologies, score, created_at FROM interview_results WHERE user_id = ? ORDER BY created_at DESC`,
    [userId],
    (err, results) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' })
      }
      res.json(results)
    }
  )
})

// Get user profile
app.get('/api/user/:userId', (req, res) => {
  const { userId } = req.params

  db.get(
    `SELECT id, name, email, username, created_at FROM users WHERE id = ?`,
    [userId],
    (err, user) => {
      if (err) {
        return res.status(500).json({ error: 'Database error' })
      }
      if (!user) {
        return res.status(404).json({ error: 'User not found' })
      }
      res.json(user)
    }
  )
})

// Analyze answers using OpenAI (server-side)
app.post('/api/analyze-answer', async (req, res) => {
  const apiKey = process.env.OPENAI_API_KEY
  const { technologies, recordedAnswers, interviewQuestions } = req.body || {}
  if (!recordedAnswers || !Array.isArray(recordedAnswers)) {
    return res.status(400).json({ error: 'recordedAnswers (array) required' })
  }

  // If OPENAI_API_KEY is not configured, return a mock response so the demo works offline
  if (!apiKey) {
    const totalLength = recordedAnswers.reduce((sum, r) => sum + ((r.answer || '').toString().length), 0)
    const avgLength = Math.round(totalLength / (recordedAnswers.length || 1))
    const mockScore = Math.max(45, Math.min(92, Math.round(avgLength / 2)))
    const analysis = `Mock analysis: ${recordedAnswers.length} answers processed. This is a local demo response when OPENAI_API_KEY is not set.`
    const suggestions = [
      'Structure answers using STAR (Situation-Task-Action-Result).',
      'Use concrete examples and metrics where possible.',
      'Reduce filler words and pause briefly to collect your thoughts.'
    ]
    return res.json({ score: mockScore, analysis, suggestions })
  }

  const qaText = (recordedAnswers || []).map(r => {
    const q = (interviewQuestions || []).find(qi => qi.id === r.questionId)
    const questionText = q?.text || `Question ${r.questionId}`
    const answerText = (r.answer || '').toString()
    return `Q: ${questionText}\nA: ${answerText}`
  }).join('\n\n')

  const systemPrompt = `You are an expert interview coach. Given a list of interview questions and the candidate's answers, return a JSON object with keys: score (integer 0-100), analysis (short paragraph), suggestions (array of short suggestions). Respond with JSON only.`

  try {
    const openaiResp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-3.5-turbo',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Technologies: ${technologies}\n\n${qaText}` }
        ],
        temperature: 0.2,
        max_tokens: 500
      })
    })

    if (!openaiResp.ok) {
      const errText = await openaiResp.text()
      console.error('OpenAI API error:', errText)
      return res.status(502).json({ error: 'OpenAI API error', details: errText })
    }

    const data = await openaiResp.json()
    const content = data.choices?.[0]?.message?.content || ''
    const jsonMatch = content.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return res.status(200).json({ raw: content })

    const parsed = JSON.parse(jsonMatch[0])
    return res.json(parsed)
  } catch (err) {
    console.error('Analyze route error', err)
    return res.status(500).json({ error: 'Server error' })
  }
})

// Parse resume (simple keyword parser -> returns detected technologies + suggested questions)
app.post('/api/parse-resume', (req, res) => {
  const { resumeText } = req.body || {}
  if (!resumeText || typeof resumeText !== 'string' || !resumeText.trim()) {
    return res.status(400).json({ error: 'resumeText (string) required' })
  }
  const t = resumeText.toLowerCase()
  const detectedSet = new Set()
  if (t.includes('java')) detectedSet.add('java')
  if (t.includes('python')) detectedSet.add('python')
  if (t.includes('react') || t.includes('frontend')) detectedSet.add('full-stack')
  if (t.includes('node') || t.includes('express') || t.includes('backend')) detectedSet.add('full-stack')
  if (t.includes('sql') || t.includes('database') || t.includes('postgres') || t.includes('mysql')) detectedSet.add('dbms')

  const detectedTechnologies = Array.from(detectedSet)

  const questionBank = {
    java: [
      { id: 101, text: 'Explain the Java memory model and garbage collection.' },
      { id: 102, text: 'How do you implement thread-safety in Java? Provide examples.' }
    ],
    python: [
      { id: 201, text: 'Describe how you would optimize a slow Python function.' },
      { id: 202, text: 'Explain the difference between a list and a generator in Python.' }
    ],
    'full-stack': [
      { id: 301, text: 'Design a REST API for a simple todo application.' },
      { id: 302, text: 'How would you optimize page load performance in a React app?' }
    ],
    dbms: [
      { id: 401, text: 'Design a database schema for an e-commerce product catalog.' },
      { id: 402, text: 'Explain indexing strategies for large dataset queries.' }
    ]
  }

  const suggestedQuestions = detectedTechnologies.flatMap(d => questionBank[d] ? questionBank[d].slice(0,2) : [])
  // fallback to a general question if nothing detected
  if (suggestedQuestions.length === 0) suggestedQuestions.push({ id: 900, text: 'Tell me about a recent project you are proud of.' })

  res.json({ detectedTechnologies, suggestedQuestions })
})

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'Server is running' })
})

// Start server
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`)
})

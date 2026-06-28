require('dotenv').config();
const { google } = require('googleapis');
const OpenAI = require('openai');

const {
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI,
  GOOGLE_REFRESH_TOKEN,
  OPENAI_API_KEY,
  ACCOUNT_ID,
  LOCATION_ID
} = process.env;

// Initialize OpenAI client
const openai = new OpenAI({
  apiKey: OPENAI_API_KEY,
});

// Initialize Google OAuth2 Client
const oauth2Client = new google.auth.OAuth2(
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI
);

// Set the refresh token for the OAuth2 client
oauth2Client.setCredentials({
  refresh_token: GOOGLE_REFRESH_TOKEN
});

// Helper for delay to manage rate limits
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function fetchUnrepliedReviews() {
  const url = `https://mybusiness.googleapis.com/v4/accounts/${ACCOUNT_ID}/locations/${LOCATION_ID}/reviews`;
  
  try {
    const response = await oauth2Client.request({ url, method: 'GET' });
    const reviews = response.data.reviews || [];
    
    // Filter for unreplied reviews
    const unrepliedReviews = reviews.filter(review => !review.reviewReply);
    return unrepliedReviews;
  } catch (error) {
    console.error('Error fetching reviews:', error.response?.data || error.message);
    return [];
  }
}

async function draftReply(review) {
  const reviewerName = review.reviewer?.displayName || 'Customer';
  const starRating = review.starRating || '5';
  const comment = review.comment || 'No comment provided.';
  
  const systemPrompt = `
You are an expert review responder representing a local business.
Review context:
- Reviewer Name: ${reviewerName}
- Star Rating: ${starRating}
- Review Comment: "${comment}"

Your goal is to draft a reply that strictly adheres to the following Google 2026 Signal Integrity policies:
1. The response MUST be under 4 sentences.
2. Use a natural, human tone.
3. DO NOT use keyword stuffing (e.g., do not say "Thanks for reviewing our Boulder HVAC business").
4. Use "I" instead of "We".
5. Seamlessly address the specific context of the user's review.

Output only the review response text.
`;

  try {
    const completion = await openai.chat.completions.create({
      model: 'gpt-4o', // The latest generally available robust model
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: 'Draft the reply.' }
      ],
      max_tokens: 150,
      temperature: 0.7
    });
    
    return completion.choices[0].message.content.trim();
  } catch (error) {
    console.error('Error generating reply from OpenAI:', error.response?.data || error.message);
    return null;
  }
}

async function postReply(reviewId, replyText) {
  const url = `https://mybusiness.googleapis.com/v4/accounts/${ACCOUNT_ID}/locations/${LOCATION_ID}/reviews/${reviewId}/reply`;
  
  try {
    await oauth2Client.request({
      url,
      method: 'PUT',
      data: {
        comment: replyText
      }
    });
    console.log(`Successfully replied to review ${reviewId}`);
  } catch (error) {
    console.error(`Error posting reply to ${reviewId}:`, error.response?.data || error.message);
  }
}

async function main() {
  console.log('Starting Automated Review Response Engine...');
  
  const unrepliedReviews = await fetchUnrepliedReviews();
  console.log(`Found ${unrepliedReviews.length} unreplied reviews.`);
  
  for (const review of unrepliedReviews) {
    console.log(`\nProcessing review from ${review.reviewer?.displayName || 'Unknown'} (Rating: ${review.starRating})`);
    
    const replyText = await draftReply(review);
    if (replyText) {
      console.log(`Drafted Reply: "${replyText}"`);
      await postReply(review.reviewId, replyText);
    } else {
      console.log('Skipping due to failure in drafting reply.');
    }
    
    // Delay 2 seconds between processing reviews to respect API rate limits
    await delay(2000);
  }
  
  console.log('\nFinished processing all unreplied reviews.');
}

main();

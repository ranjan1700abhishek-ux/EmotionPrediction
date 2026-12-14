from keras.utils import pad_sequences
from tensorflow.keras.preprocessing.text import Tokenizer
from keras.models import load_model  # Updated for consistency
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from fastapi import FastAPI, HTTPException
import numpy as np
import pickle
import re


"""
1. We are going to make some contants like:
A. Model Path (BiGRU)
B. Tokenizer Path
C. Max sequence length
D. Emotion labels
E. Emotion emojis

"""
# A. Model Path (BiGRU)
model_path = "Artifacts/BiGRU_Model.keras"


# B. Tokenizer Path
tokenizer_path = "Artifacts/tokenizer.pkl"

# C. Max sequence length
max_sequence_length = 50

# D. Emotion labels
emotion_labels = ['sadness', 'joy', 'love', 'anger', 'fear', 'surprise']

# E. Emotion emojis
emotion_emojis = {
    'sadness': '😢',
    'joy': '😊',
    'love': '❤️',
    'anger': '😡',
    'fear': '😨',
    'surprise': '😲'
}

"""
2. Preprocess the upcoming text 
A. Clean raw text so it  matches the format used while training the model. 
B. convert the text into lowercase.
C. Remove punctuation and special characters.
D. Remove extra spaces.
"""
def preprocess_text(text: str) -> str:
    text = text.lower()
    text = re.sub(r"'","", text) 
    text = re.sub(r"[^a-zA-Z0-9\s]", "", text)  # Remove punctuation and special characters
    text = re.sub(r"\s+", " ", text).strip()  # Remove extra spaces
    return text



"""
3. Request and Response Models
A. Text Input -> the text send by user
B. Predicted Emotion Output -> Output of the model after prediction
C. Health response (server health check)
"""
class TextInput(BaseModel):
    text: str = Field(..., 
    min_length=1,
    max_length=2000,
    description="Input text for analyzing emotion",
    json_schema_extra={
        "example": "I am feeling very happy today!"}
    )

class PredictionResponse(BaseModel):
    text: str 

    predicted_emotion: str 
    confidence : float
    all_probabilities: dict[str, float]
    
class HealthResponse(BaseModel):
    status: str = Field(..., description="Server health status")
    model_loaded: bool 

"""
4. Model Loading and LifeSpan Management
Load the model and tokenizer once the server starts up

"""

dl_model = {}

async def lifespan(app: FastAPI):
    print('Loading model and tokenizer...')
    dl_model['BiGRU'] = load_model(model_path)                  #BiGRU model loading

    with open(tokenizer_path, 'rb') as file:
        tokenizer = pickle.load(file)
    dl_model['Tokenizer'] = tokenizer
    print('Model are loaded successfully....!')

    yield  # Pause , model is loaded and server is running and at this point model is available for inference

    dl_model.clear()  # Clear the model and tokenizer from memory when the server shuts down
    # Cleanup code if needed when the server shuts down


"""
5. Mount the static files to the FastAPI app
A.  Enable CORS (Cross-Origin Resource Sharing) to allow requests from different origins.

"""

app = FastAPI(
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)

app.mount("/static", StaticFiles(directory="static"), name="static")

"""
6. API Endpoints
A. Server UI at home page ('/')
B. Health Check Endpoint ('/health')
C. Predict Emotion Endpoint ('/predict')
"""

# A. Server UI at home page ('/')
@app.get("/", include_in_schema=False)
def serve_ui():
    return FileResponse("static/index.html")

# B. Health Check Endpoint ('/health')
@app.get("/health", response_model=HealthResponse)
async def health_check():
    return HealthResponse(status="Server is running", model_loaded=bool(dl_model))

# C. Predict Emotion Endpoint ('/predict')
@app.post("/predict", response_model=PredictionResponse)
def predict_emotion(text_input: TextInput):
    
    BiGRU_model     = dl_model.get('BiGRU')
    tokenizer_model = dl_model.get('Tokenizer')

    if BiGRU_model is None or tokenizer_model is None:
        raise HTTPException(status_code=503, detail="Model or tokenizer not loaded. Please try again later.")


    #1. Clean the input text
    cleaned_text = preprocess_text(text_input.text)

    #2. convert the text into a sequence of integers using the tokenizer
    #3. Pad the sequence to a fixed length
    tokenizer_text = tokenizer_model.texts_to_sequences([cleaned_text])
    padded_sequence = pad_sequences(
        tokenizer_text, 
        maxlen=max_sequence_length,
        padding='post',
        truncating='post'
    )

    #4. run the prediction using the BiGRU model
    probabilities     = BiGRU_model.predict(padded_sequence)[0]
    top_emotion_index = int(np.argmax(probabilities))
    all_probabilities = {label: float(prob) for label, prob in zip(emotion_labels, probabilities)}

    #5. return the top emotion and full probabilities breakdown
    return PredictionResponse(
        text=text_input.text,
        predicted_emotion=emotion_labels[top_emotion_index],
        confidence=float(probabilities[top_emotion_index]),
        all_probabilities=all_probabilities
    )


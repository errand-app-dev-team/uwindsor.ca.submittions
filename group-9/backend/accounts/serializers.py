from django.contrib.auth import get_user_model
from rest_framework import serializers

from .models import AerrandUser

User = get_user_model()


class RegisterSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=150)
    business = serializers.CharField(max_length=150, required=False, allow_blank=True)
    email = serializers.EmailField(max_length=150)
    password = serializers.CharField(write_only=True, min_length=8, max_length=128)

    def validate_email(self, value):
        email = value.strip().lower()
        if User.objects.filter(username=email).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return email

    def create(self, validated_data):
        name = validated_data["name"].strip()
        first, _, last = name.partition(" ")

        # 1. Login account (auth_user): stores the hashed password.
        user = User.objects.create_user(
            username=validated_data["email"],
            email=validated_data["email"],
            password=validated_data["password"],
            first_name=first,
            last_name=last,
        )

        # 2. Aerrand details (aerrand_users). If this fails, remove the login
        #    account too so we never keep a half-registered user.
        try:
            AerrandUser.objects.create(
                user=user,
                full_name=name,
                email=user.email,
                business_name=validated_data.get("business", "").strip(),
            )
        except Exception:
            user.delete()
            raise

        return user


class LoginSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True)


LINKEDIN_RE = r"^https://(www\.|[a-z]{2}\.)?linkedin\.com/in/[A-Za-z0-9\-_%]{3,100}/?$"


class VerificationSerializer(serializers.Serializer):
    """The business's verification form. Same rules as the form in the dashboard."""

    business_name = serializers.CharField(max_length=150)
    website = serializers.CharField(max_length=300, required=False, allow_blank=True)
    business_type = serializers.CharField(max_length=60, required=False, allow_blank=True)
    city = serializers.CharField(max_length=100, required=False, allow_blank=True)
    monthly_volume = serializers.CharField(max_length=60, required=False, allow_blank=True)
    description = serializers.CharField(min_length=20, max_length=500)
    applicant_name = serializers.CharField(max_length=150)
    applicant_title = serializers.CharField(max_length=150, required=False, allow_blank=True)
    linkedin_url = serializers.RegexField(
        LINKEDIN_RE, max_length=300,
        error_messages={"invalid": "Enter your LinkedIn profile link, like https://www.linkedin.com/in/your-name"},
    )
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    confirmed = serializers.BooleanField()

    def validate_website(self, value):
        value = value.strip()
        if value and not value.startswith(("http://", "https://")):
            raise serializers.ValidationError("The website must start with http:// or https://")
        return value

    def validate_confirmed(self, value):
        if not value:
            raise serializers.ValidationError("Please confirm you can act for this business.")
        return value

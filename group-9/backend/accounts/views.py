from django.contrib.auth import authenticate
from django.contrib.auth.models import update_last_login
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import AerrandUser, BusinessVerification
from .serializers import LoginSerializer, RegisterSerializer, VerificationSerializer
from .tokens import TokenAuthentication, make_token


def email(kind, user, data):
    from emails import sender  # imported here: the emails app is optional for this module

    sender.to_business(kind, user, data)


def user_data(user):
    # Users created before aerrand_users existed get their record made here.
    profile, _ = AerrandUser.objects.get_or_create(
        user=user,
        defaults={
            "full_name": f"{user.first_name} {user.last_name}".strip(),
            "email": user.email,
        },
    )
    return {
        "id": str(user.pk),
        "email": profile.email,
        "name": profile.full_name,
        "business": profile.business_name,
        "approvalStatus": profile.approval_status,
    }


class RegisterView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        from emails import sender

        email("welcome", user, {"first_name": sender.first_name(user), "business": sender.business_name(user)})
        return Response(
            {"user": user_data(user), "token": make_token(user)},
            status=status.HTTP_201_CREATED,
        )


class LoginView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].strip().lower()
        user = authenticate(username=email, password=serializer.validated_data["password"])
        if user is None:
            return Response({"detail": "Invalid email or password."},
                            status=status.HTTP_401_UNAUTHORIZED)
        update_last_login(None, user)
        return Response({"user": user_data(user), "token": make_token(user)})


class MeView(APIView):
    authentication_classes = [TokenAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(user_data(request.user))


class ConfirmPasswordView(APIView):
    """Re-checks the signed-in user's password before sensitive actions like creating API keys."""

    authentication_classes = [TokenAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not request.user.check_password(request.data.get("password", "")):
            return Response({"detail": "That password is not right. Try again."},
                            status=status.HTTP_400_BAD_REQUEST)
        return Response(status=status.HTTP_204_NO_CONTENT)


def verification_data(v):
    """What the business sees about its request. Checks, notes and activity are never included."""
    return {
        "id": str(v.pk),
        "status": v.status,
        "business": {
            "name": v.business_name,
            "website": v.website,
            "type": v.business_type,
            "city": v.city,
            "monthlyVolume": v.monthly_volume,
            "description": v.description,
        },
        "applicant": {
            "name": v.applicant_name,
            "title": v.applicant_title,
            "linkedinUrl": v.linkedin_url,
            "email": v.user.email,
            "phone": v.phone,
        },
        "messageToBusiness": v.message_to_business or None,
        "submittedAt": v.submitted_at,
        "updatedAt": v.updated_at,
    }


class VerificationView(APIView):
    """GET: my verification request (404 if none). POST: send it, or resubmit after changes."""

    authentication_classes = [TokenAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request):
        verification = BusinessVerification.objects.filter(user=request.user).first()
        if verification is None:
            return Response({"detail": "No verification request yet."}, status=status.HTTP_404_NOT_FOUND)
        return Response(verification_data(verification))

    def post(self, request):
        serializer = VerificationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        data.pop("confirmed")

        verification = BusinessVerification.objects.filter(user=request.user).first()
        if verification and verification.status == "approved":
            return Response({"detail": "Your business is already approved."}, status=status.HTTP_409_CONFLICT)

        is_new = verification is None
        if is_new:
            verification = BusinessVerification(user=request.user)
        for field, value in data.items():
            setattr(verification, field, value)
        verification.status = "pending"  # a resubmission goes back into the review queue
        verification.message_to_business = ""
        if is_new:
            verification.log("submitted", "Submitted for verification", data["applicant_name"])
        else:
            verification.log("resubmitted", "Updated details and resubmitted", data["applicant_name"])
        verification.save()
        from emails import sender

        email("verification_received", request.user, {"business": verification.business_name, "applicant": verification.applicant_name})
        sender.to_team(
            "team_new_business",
            {
                "business": verification.business_name,
                "applicant": verification.applicant_name,
                "email": request.user.email,
                "website": verification.website,
            },
        )
        return Response(verification_data(verification), status=status.HTTP_201_CREATED)